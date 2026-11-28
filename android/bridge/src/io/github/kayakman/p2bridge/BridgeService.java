package io.github.kayakman.p2bridge;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * Serves 127.0.0.1:47212 for p2 (Termux). A client sends one line,
 * "P2BRIDGE1 <pairing code> <usb|ble|auto|check>", and gets "READY <usb|ble>" (then raw
 * packet bytes both ways), "OK …" for check, or "ERROR <reason>". One client at a time.
 */
public final class BridgeService extends Service {
    static final int PORT = 47212;
    static final String ACTION_STOP = "io.github.kayakman.p2bridge.STOP";
    private static final String HELLO = "P2BRIDGE1";
    private static final String CHANNEL = "bridge";

    static volatile boolean running;
    static volatile String status = "";

    private ServerSocket server;
    private volatile Socket client;
    private volatile Link link;

    /** The code p2 must present; made once, on first use. */
    static String pairingCode(Context c) {
        SharedPreferences prefs = c.getSharedPreferences("bridge", Context.MODE_PRIVATE);
        String code = prefs.getString("code", null);
        if (code == null) {
            String alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
            SecureRandom rnd = new SecureRandom();
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < 12; i++) {
                if (i > 0 && i % 4 == 0) b.append('-');
                b.append(alphabet.charAt(rnd.nextInt(alphabet.length())));
            }
            code = b.toString();
            prefs.edit().putString("code", code).apply();
        }
        return code;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        goForeground();
        if (!running) {
            running = true;
            setStatus(getString(R.string.status_waiting, PORT));
            new Thread(new Runnable() { @Override public void run() { acceptLoop(); } }, "p2-bridge-accept").start();
        }
        return START_STICKY;
    }

    private void goForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, getString(R.string.channel), NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(getString(R.string.notification))
                .setContentIntent(open)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(1, n);
    }

    private void acceptLoop() {
        try {
            server = new ServerSocket();
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT), 2);
            while (running) {
                final Socket s = server.accept();
                new Thread(new Runnable() { @Override public void run() { serve(s); } }, "p2-bridge-client").start();
            }
        } catch (IOException e) {
            if (running) setStatus(getString(R.string.status_error, e.getMessage()));
        }
    }

    private void serve(Socket s) {
        boolean opened = false;
        try {
            s.setSoTimeout(10000);
            InputStream in = s.getInputStream();
            final OutputStream out = s.getOutputStream();
            String[] hello = readLine(in).split(" ");
            if (hello.length != 3 || !HELLO.equals(hello[0])) { reply(out, "ERROR not a p2 client"); return; }
            if (!MessageDigest.isEqual(hello[1].getBytes(StandardCharsets.UTF_8), pairingCode(this).getBytes(StandardCharsets.UTF_8))) {
                reply(out, "ERROR wrong pairing code: run p2 android pair with the code shown in P2 Bridge");
                return;
            }
            String mode = hello[2];
            if (mode.equals("check")) { reply(out, "OK P2 Bridge 0.1"); return; }
            synchronized (this) {
                if (client != null) { reply(out, "ERROR the pedal is in use by another p2"); return; }
                client = s;
            }
            boolean usb = mode.equals("usb") || (mode.equals("auto") && UsbLink.find(this) != null);
            final Link l = usb ? new UsbLink(this) : new BleLink(this);
            setStatus(getString(R.string.status_connecting, usb ? "USB" : "Bluetooth"));
            try {
                l.open(new Link.Sink() {
                    @Override public void onData(byte[] data) {
                        try { synchronized (out) { out.write(data); out.flush(); } } catch (IOException e) { closeQuietly(); }
                    }
                    @Override public void onClosed(String reason) { closeQuietly(); }
                });
            } catch (Exception e) {
                l.close();
                reply(out, "ERROR " + e.getMessage());
                setStatus(getString(R.string.status_error, e.getMessage()));
                return;
            }
            link = l;
            opened = true;
            setStatus(getString(usb ? R.string.status_usb : R.string.status_ble));
            synchronized (out) { reply(out, "READY " + l.name()); }
            s.setSoTimeout(0);
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) {
                byte[] packet = new byte[n];
                System.arraycopy(buf, 0, packet, 0, n);
                l.write(packet);
            }
        } catch (IOException e) {
            // client gone or link failed: fall through and release everything
        } finally {
            synchronized (this) {
                if (client == s) {
                    if (link != null) link.close();
                    link = null;
                    client = null;
                    if (running && opened) setStatus(getString(R.string.status_waiting, PORT));
                }
            }
            try { s.close(); } catch (IOException ignored) { }
        }
    }

    private void closeQuietly() {
        Socket s = client;
        if (s != null) try { s.close(); } catch (IOException ignored) { }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0 && c != '\n') {
            if (b.size() > 200) throw new IOException("line too long");
            b.write(c);
        }
        return b.toString("UTF-8").trim();
    }

    private static void reply(OutputStream out, String line) throws IOException {
        out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    private void setStatus(String s) {
        status = s;
    }

    @Override
    public void onDestroy() {
        running = false;
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        closeQuietly();
        status = getString(R.string.status_stopped);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
