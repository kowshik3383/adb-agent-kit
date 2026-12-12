package io.adbk.smoke;

import android.app.Activity;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class MainActivity extends Activity {
    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        TextView status = new TextView(this);
        status.setText("Fixture ready");
        Button confirm = new Button(this);
        confirm.setText("Confirm fixture");
        confirm.setOnClickListener(view -> status.setText("Fixture confirmed"));
        layout.addView(status);
        layout.addView(confirm);
        setContentView(layout);
    }
}
