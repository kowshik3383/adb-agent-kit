package com.adbk;

import android.app.Instrumentation;
import android.os.Bundle;

public final class InstrumentationServer extends Instrumentation {
  @Override public void onCreate(Bundle arguments) {
    super.onCreate(arguments);
    start();
  }

  @Override public void onStart() {
    Bundle status = new Bundle();
    int result = android.app.Activity.RESULT_CANCELED;
    try {
      new ServerCore().serve(getUiAutomation(), getTargetContext().getFilesDir().getAbsolutePath());
      result = android.app.Activity.RESULT_OK;
    } catch (Exception error) {
      status.putString("failure", error.getClass().getSimpleName());
    } finally {
      finish(result, status);
    }
  }
}
