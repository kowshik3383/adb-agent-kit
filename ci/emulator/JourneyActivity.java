package io.adbk.smoke;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

// Local test data only. No account, network or camera access.
public final class JourneyActivity extends Activity {
    private LinearLayout layout;
    private TextView status;
    private int count;

    private Button button(String label) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(label);
        layout.addView(b);
        return b;
    }

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getIntent().getBooleanExtra("canvas", false)) {
            setContentView(new android.view.View(this) {
                @Override protected void onDraw(android.graphics.Canvas canvas) {
                    canvas.drawColor(android.graphics.Color.WHITE);
                    android.graphics.Paint paint = new android.graphics.Paint(1);
                    paint.setTextSize(getWidth() / 9f);
                    paint.setTextAlign(android.graphics.Paint.Align.CENTER);
                    canvas.drawText("Continue", getWidth() / 2f, getHeight() / 2f, paint);
                }
            });
            return;
        }
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setFocusableInTouchMode(true);
        status = new TextView(this);
        layout.addView(status);
        status.setText(checkSelfPermission("android.permission.CAMERA") == PackageManager.PERMISSION_GRANTED
                ? "Permission granted" : "Permission denied");
        EditText name = new EditText(this);
        name.setContentDescription("Demo name");
        name.setSingleLine(true);
        layout.addView(name);
        button("Sign in").setOnClickListener(view -> {
            if (!name.getText().toString().equals("東京")) {
                status.setText("Invalid name");
                return;
            }
            view.setEnabled(false);
            status.setText("Signing in");
            status.postDelayed(this::showHome, 500);
        });
        button("Request camera").setOnClickListener(view ->
                requestPermissions(new String[]{"android.permission.CAMERA"}, 71));
        setContentView(layout);
    }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] grants) {
        super.onRequestPermissionsResult(request, names, grants);
        if (request == 71 && grants.length == 1) {
            status.setText(grants[0] == PackageManager.PERMISSION_GRANTED
                    ? "Dialog allowed" : "Dialog denied");
        }
    }

    private void showHome() {
        layout.removeAllViews();
        layout.addView(status);
        status.setText("Welcome 東京");
        for (String key : new String[]{"One", "Two"}) {
            Button option = button("Select");
            option.setContentDescription("Choice " + key);
            option.setOnClickListener(view -> status.setText("Selected " + key));
        }
        Button counter = button("Increment");
        counter.setOnClickListener(view -> status.setText("Count " + (++count)));
        counter.setOnLongClickListener(view -> {
            count = 0;
            status.setText("Counter reset");
            return true;
        });
        button("Open page").setOnClickListener(view -> {
            WebView page = new WebView(this);
            layout.addView(page, new LinearLayout.LayoutParams(-1, 0, 1));
            page.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView web, String url) {
                    status.setText("Page " + web.getTitle());
                }
            });
            page.loadDataWithBaseURL(null, "<title>offline</title><h1>Fixture article</h1>",
                    "text/html", "UTF-8", null);
        });
    }
}
