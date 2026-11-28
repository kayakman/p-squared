package io.github.kayakman.p2bridge;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.ParcelUuid;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * The P2 over Bluetooth LE, as the Mac helper does it: data service FFF0, notifications on
 * the characteristics that notify, writes on the one that accepts them. The link takes 20
 * bytes per write (longer writes are ignored by the pedal), so packets are split and each
 * piece waits for the previous write to complete.
 */
@SuppressWarnings({"MissingPermission", "deprecation"})
final class BleLink extends BluetoothGattCallback implements Link {
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final UUID ADVERTISED = UUID.fromString("00001000-0000-1000-8000-00805f9b34fb");
    private static final int CHUNK = 20;

    private final Context context;
    private final SharedPreferences prefs;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic writeChar;
    private final ArrayDeque<BluetoothGattCharacteristic> toEnable = new ArrayDeque<>();
    private volatile CountDownLatch ready;
    private final Semaphore inFlight = new Semaphore(1);
    private volatile String failure;
    private volatile boolean isReady, closing;
    private Sink sink;

    BleLink(Context context) {
        this.context = context;
        this.prefs = context.getSharedPreferences("bridge", Context.MODE_PRIVATE);
    }

    @Override public String name() { return "ble"; }

    static boolean hasPermission(Context c) {
        if (Build.VERSION.SDK_INT >= 31) {
            return c.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
                    && c.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED;
        }
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void open(Sink sink) throws Exception {
        this.sink = sink;
        if (!hasPermission(context)) throw new IOException("no Bluetooth permission: open P2 Bridge and allow it");
        BluetoothManager bm = (BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = bm == null ? null : bm.getAdapter();
        if (adapter == null) throw new IOException("this phone has no Bluetooth");
        if (!adapter.isEnabled()) throw new IOException("Bluetooth is off");
        // Straight to the pedal used last time; scan only the first time or if that fails.
        String address = prefs.getString("ble_address", null);
        BluetoothDevice device = address != null ? adapter.getRemoteDevice(address) : scan(adapter);
        if (!connect(device) && address != null) {
            prefs.edit().remove("ble_address").apply();
            close();
            closing = false;
            failure = null;
            if (!connect(scan(adapter))) throw new IOException(failure != null ? failure : "could not connect to the P2");
        } else if (!isReady) {
            throw new IOException(failure != null ? failure : "could not connect to the P2");
        }
        prefs.edit().putString("ble_address", gatt.getDevice().getAddress()).apply();
    }

    private boolean connect(BluetoothDevice device) throws InterruptedException {
        ready = new CountDownLatch(1);
        isReady = false;
        writeChar = null;
        toEnable.clear();
        gatt = device.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE);
        return ready.await(20, TimeUnit.SECONDS) && isReady;
    }

    /** Looks for the pedal: the name it advertises (its Bluetooth name) or its service 1000. */
    private BluetoothDevice scan(BluetoothAdapter adapter) throws Exception {
        BluetoothLeScanner scanner = adapter.getBluetoothLeScanner();
        if (scanner == null) throw new IOException("Bluetooth scanning is not available");
        final BluetoothDevice[] found = {null};
        final CountDownLatch seen = new CountDownLatch(1);
        ScanCallback cb = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) {
                String n = r.getScanRecord() != null ? r.getScanRecord().getDeviceName() : null;
                if (n == null) n = r.getDevice().getName();
                List<ParcelUuid> uuids = r.getScanRecord() != null ? r.getScanRecord().getServiceUuids() : null;
                String low = n == null ? "" : n.toLowerCase(Locale.ROOT);
                boolean match = low.contains("p2") || low.contains("prime") || low.contains("mooer")
                        || (uuids != null && uuids.contains(new ParcelUuid(ADVERTISED)));
                if (match && found[0] == null) {
                    found[0] = r.getDevice();
                    seen.countDown();
                }
            }
        };
        ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        scanner.startScan(null, settings, cb);
        try {
            if (!seen.await(15, TimeUnit.SECONDS)) {
                throw new IOException("P2 not found over Bluetooth (on, nearby, and not connected to the Prime app?)");
            }
        } finally {
            scanner.stopScan(cb);
        }
        return found[0];
    }

    @Override
    public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
        if (state == BluetoothProfile.STATE_CONNECTED) {
            g.discoverServices();
        } else if (state == BluetoothProfile.STATE_DISCONNECTED) {
            if (isReady && !closing && sink != null) sink.onClosed("the P2 disconnected");
            if (!isReady) {
                failure = "could not connect to the P2 (status " + status + ")";
                ready.countDown();
            }
        }
    }

    @Override
    public void onServicesDiscovered(BluetoothGatt g, int status) {
        BluetoothGattService data = null;
        for (BluetoothGattService s : g.getServices()) {
            if (isStandard(s.getUuid())) continue;
            boolean notifies = false, writes = false;
            for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
                int p = c.getProperties();
                if ((p & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0) notifies = true;
                if ((p & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0) writes = true;
            }
            if (notifies && writes && (data == null || short16(s.getUuid()) == 0xFFF0)) data = s;
        }
        if (data == null) {
            failure = "the P2's data service was not found";
            ready.countDown();
            return;
        }
        List<BluetoothGattCharacteristic> chars = new ArrayList<>(data.getCharacteristics());
        for (BluetoothGattCharacteristic c : chars) {
            int p = c.getProperties();
            if (writeChar == null && (p & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) writeChar = c;
            if ((p & (BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_INDICATE)) != 0) toEnable.add(c);
        }
        if (writeChar == null) {
            for (BluetoothGattCharacteristic c : chars) {
                if ((c.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0) { writeChar = c; break; }
            }
        }
        writeChar.setWriteType((writeChar.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
                ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
        enableNext(g);
    }

    /** Subscribes to one characteristic at a time (GATT runs one operation at a time). */
    private void enableNext(BluetoothGatt g) {
        BluetoothGattCharacteristic c = toEnable.poll();
        if (c == null) {
            isReady = true;
            ready.countDown();
            return;
        }
        g.setCharacteristicNotification(c, true);
        BluetoothGattDescriptor d = c.getDescriptor(CCCD);
        if (d == null) { enableNext(g); return; }
        byte[] v = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0
                ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
        if (Build.VERSION.SDK_INT >= 33) g.writeDescriptor(d, v);
        else { d.setValue(v); g.writeDescriptor(d); }
    }

    @Override
    public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
        enableNext(g);
    }

    @Override
    public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
        if (value != null && value.length > 0 && sink != null) sink.onData(value);
    }

    @Override
    public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
        if (Build.VERSION.SDK_INT < 33) onCharacteristicChanged(g, c, c.getValue());
    }

    @Override
    public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
        inFlight.release();
    }

    @Override
    public synchronized void write(byte[] packet) throws IOException {
        for (int off = 0; off < packet.length; off += CHUNK) {
            byte[] chunk = Arrays.copyOfRange(packet, off, Math.min(packet.length, off + CHUNK));
            try {
                if (!inFlight.tryAcquire(3, TimeUnit.SECONDS)) throw new IOException("Bluetooth write timed out");
            } catch (InterruptedException e) {
                throw new IOException("interrupted");
            }
            boolean sent = false;
            for (int tries = 0; tries < 20 && !sent; tries++) {
                if (Build.VERSION.SDK_INT >= 33) {
                    sent = gatt.writeCharacteristic(writeChar, chunk, writeChar.getWriteType()) == BluetoothGatt.GATT_SUCCESS;
                } else {
                    writeChar.setValue(chunk);
                    sent = gatt.writeCharacteristic(writeChar);
                }
                if (!sent) {
                    try { Thread.sleep(10); } catch (InterruptedException ignored) { }
                }
            }
            if (!sent) {
                inFlight.release();
                throw new IOException("Bluetooth write failed");
            }
        }
    }

    @Override
    public void close() {
        closing = true;
        if (gatt != null) {
            gatt.disconnect();
            gatt.close();
            gatt = null;
        }
        inFlight.drainPermits(); // wake a writer waiting for a reply that will not come
        inFlight.release();
    }

    private static int short16(UUID u) {
        return (int) ((u.getMostSignificantBits() >>> 32) & 0xFFFF);
    }

    /** Generic services (GAP, GATT, device info, battery) are not the data channel. */
    private static boolean isStandard(UUID u) {
        int s = short16(u);
        return u.toString().endsWith("-0000-1000-8000-00805f9b34fb") && (s == 0x1800 || s == 0x1801 || s == 0x180A || s == 0x180F);
    }
}
