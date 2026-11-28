package io.github.kayakman.p2bridge;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

/** One screen: status, pairing code, start/stop and how to use it from Termux. */
public final class MainActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status;
    private Button toggle;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        int pad = dp(20);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(pad, pad, pad, pad);

        TextView title = text(getString(R.string.app_name), 26);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(title);
        col.addView(spaced(text(getString(R.string.intro), 15)));

        status = text("", 17);
        col.addView(spaced(status));

        col.addView(spaced(text(getString(R.string.code_label), 13)));
        LinearLayout codeRow = new LinearLayout(this);
        codeRow.setGravity(Gravity.CENTER_VERTICAL);
        final String code = BridgeService.pairingCode(this);
        TextView codeView = text(code, 22);
        codeView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        codeView.setTextIsSelectable(true);
        codeRow.addView(codeView, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        Button copy = new Button(this);
        copy.setText(R.string.copy);
        copy.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("p2", code));
                Toast.makeText(MainActivity.this, R.string.copied, Toast.LENGTH_SHORT).show();
            }
        });
        codeRow.addView(copy);
        col.addView(codeRow);

        toggle = new Button(this);
        toggle.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (BridgeService.running) {
                    startService(new Intent(MainActivity.this, BridgeService.class).setAction(BridgeService.ACTION_STOP));
                } else {
                    start();
                }
                handler.postDelayed(new Runnable() { @Override public void run() { refresh(); } }, 300);
            }
        });
        col.addView(spaced(toggle));
        col.addView(spaced(text(getString(R.string.howto), 14)));

        ScrollView scroll = new ScrollView(this);
        scroll.setFitsSystemWindows(true); // keep clear of the status and navigation bars
        scroll.addView(col);
        setContentView(scroll);

        askPermissions();
        start();
    }

    /** Bluetooth (Android 12+: nearby devices) and notifications; USB is asked when first used. */
    private void askPermissions() {
        List<String> want = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) {
            want.add(Manifest.permission.BLUETOOTH_SCAN);
            want.add(Manifest.permission.BLUETOOTH_CONNECT);
        } else {
            want.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (Build.VERSION.SDK_INT >= 33) want.add(Manifest.permission.POST_NOTIFICATIONS);
        List<String> missing = new ArrayList<>();
        for (String p : want) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        if (!missing.isEmpty()) requestPermissions(missing.toArray(new String[0]), 1);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (!BleLink.hasPermission(this)) Toast.makeText(this, R.string.need_permission, Toast.LENGTH_LONG).show();
        start();
    }

    private void start() {
        // A connected-device service needs Bluetooth or USB permission first (Android 14+).
        if (Build.VERSION.SDK_INT >= 34 && !BleLink.hasPermission(this) && UsbLink.find(this) == null) return;
        try {
            startForegroundService(new Intent(this, BridgeService.class));
        } catch (RuntimeException e) {
            BridgeService.status = getString(R.string.status_error, e.getMessage());
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        tick();
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacksAndMessages(null);
    }

    private void tick() {
        refresh();
        handler.postDelayed(new Runnable() { @Override public void run() { tick(); } }, 1000);
    }

    private void refresh() {
        String s = BridgeService.status;
        status.setText(BridgeService.running || !s.isEmpty() ? s : getString(R.string.status_stopped));
        toggle.setText(BridgeService.running ? R.string.stop : R.string.start);
    }

    private TextView text(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        return t;
    }

    private View spaced(View v) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(16);
        v.setLayoutParams(lp);
        return v;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
