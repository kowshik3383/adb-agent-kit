package io.adbk.smoke;

import android.app.Activity;
import android.os.Bundle;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class MainActivity extends Activity {
    @Override public void onCreate(Bundle savedInstanceState) {
        if ((getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES) setTheme(android.R.style.Theme_Material_NoActionBar);
        super.onCreate(savedInstanceState);
        if (getIntent().getBooleanExtra("landscape", false)) {
            setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        }
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setFocusableInTouchMode(true);
        TextView status = new TextView(this);
        status.setText("Fixture ready");
        Button confirm = new Button(this);
        confirm.setText("Confirm fixture");
        if (getIntent().getBooleanExtra("endurance", false)) {
            confirm.setOnClickListener(view -> status.setText(
                "Fixture ready".contentEquals(status.getText()) ? "Fixture confirmed" : "Fixture ready"));
        } else {
            confirm.setOnClickListener(view ->
                status.postDelayed(() -> status.setText("Fixture confirmed"), 500));
        }
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setContentDescription("Fixture input");
        layout.addView(status);
        layout.addView(confirm);
        layout.addView(input);

        ScrollView viewport = new ScrollView(this);
        LinearLayout rows = new LinearLayout(this);
        rows.setOrientation(LinearLayout.VERTICAL);
        for (int i = 0; i < 60; i++) {
            TextView row = new TextView(this);
            row.setText("Fixture row " + i);
            row.setMinHeight((int) (64 * getResources().getDisplayMetrics().density));
            rows.addView(row);
        }
        viewport.addView(rows);
        layout.addView(viewport, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);
    }
}
