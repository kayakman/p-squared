package io.github.kayakman.p2bridge;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;

import java.io.IOException;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * The P2's HID interface over Android's USB host API: 1024-byte reports with no report ID.
 * Output reports carry [length, packet bytes…]; input reports go to p2 as they come
 * (its packet reader finds the AA 55 header and checks the CRC).
 */
final class UsbLink implements Link {
    static final int VENDOR_ID = 0x34DB, PRODUCT_ID = 0x0002, REPORT = 1024;
    private static final String ACTION_PERMISSION = "io.github.kayakman.p2bridge.USB_PERMISSION";

    private final Context context;
    private final UsbManager manager;
    private UsbDeviceConnection connection;
    private UsbInterface hid;
    private UsbEndpoint in, out;
    private volatile boolean running;
    private Thread reader;

    UsbLink(Context context) {
        this.context = context;
        this.manager = (UsbManager) context.getSystemService(Context.USB_SERVICE);
    }

    static UsbDevice find(Context context) {
        UsbManager m = (UsbManager) context.getSystemService(Context.USB_SERVICE);
        if (m == null) return null;
        for (UsbDevice d : m.getDeviceList().values()) {
            if (d.getVendorId() == VENDOR_ID && d.getProductId() == PRODUCT_ID) return d;
        }
        return null;
    }

    @Override public String name() { return "usb"; }

    @Override
    public void open(final Sink sink) throws Exception {
        UsbDevice device = find(context);
        if (device == null) throw new IOException("the P2 is not connected over USB");
        if (!manager.hasPermission(device) && !askPermission(device)) {
            throw new IOException("USB access to the P2 was not allowed");
        }
        for (int i = 0; i < device.getInterfaceCount() && hid == null; i++) {
            UsbInterface intf = device.getInterface(i);
            if (intf.getInterfaceClass() == UsbConstants.USB_CLASS_HID) hid = intf;
        }
        if (hid == null) throw new IOException("the P2 has no HID interface");
        for (int i = 0; i < hid.getEndpointCount(); i++) {
            UsbEndpoint e = hid.getEndpoint(i);
            if (e.getType() != UsbConstants.USB_ENDPOINT_XFER_INT) continue;
            if (e.getDirection() == UsbConstants.USB_DIR_IN) in = e; else out = e;
        }
        if (in == null) throw new IOException("the P2's HID interface has no input endpoint");
        connection = manager.openDevice(device);
        if (connection == null) throw new IOException("cannot open the P2 (is another app using it?)");
        if (!connection.claimInterface(hid, true)) {
            connection.close();
            throw new IOException("cannot claim the P2's HID interface (close the Prime app)");
        }
        running = true;
        reader = new Thread(new Runnable() {
            @Override public void run() {
                byte[] buf = new byte[REPORT];
                while (running) {
                    int n = connection.bulkTransfer(in, buf, buf.length, 250);
                    if (n > 0) sink.onData(Arrays.copyOf(buf, n));
                    else if (n < 0 && find(context) == null) {
                        if (running) sink.onClosed("the P2 was unplugged");
                        return;
                    }
                }
            }
        }, "p2-usb-reader");
        reader.start();
    }

    /** Shows Android's "allow access" dialog and waits for the answer. */
    private boolean askPermission(UsbDevice device) throws InterruptedException {
        final CountDownLatch done = new CountDownLatch(1);
        final boolean[] granted = {false};
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent intent) {
                granted[0] = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
                done.countDown();
            }
        };
        IntentFilter filter = new IntentFilter(ACTION_PERMISSION);
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else context.registerReceiver(receiver, filter);
        try {
            Intent intent = new Intent(ACTION_PERMISSION).setPackage(context.getPackageName());
            int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            manager.requestPermission(device, PendingIntent.getBroadcast(context, 0, intent, flags));
            done.await(60, TimeUnit.SECONDS);
            return granted[0];
        } finally {
            context.unregisterReceiver(receiver);
        }
    }

    @Override
    public synchronized void write(byte[] packet) throws IOException {
        for (int off = 0; off < packet.length; off += REPORT - 1) {
            int len = Math.min(REPORT - 1, packet.length - off);
            byte[] report = new byte[REPORT];
            report[0] = (byte) len;
            System.arraycopy(packet, off, report, 1, len);
            int n = out != null
                    ? connection.bulkTransfer(out, report, report.length, 2000)
                    // No interrupt OUT endpoint: HID SET_REPORT (output report 0) on the control pipe.
                    : connection.controlTransfer(0x21, 0x09, 0x0200, hid.getId(), report, report.length, 2000);
            if (n < 0) throw new IOException("USB write failed");
        }
    }

    @Override
    public void close() {
        running = false;
        if (reader != null) {
            try { reader.join(500); } catch (InterruptedException ignored) { }
        }
        if (connection != null) {
            try { connection.releaseInterface(hid); } catch (RuntimeException ignored) { }
            connection.close();
            connection = null;
        }
    }
}
