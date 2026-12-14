package com.adbk;

import android.app.UiAutomation;
import java.io.IOException;
import com.android.uiautomator.testrunner.UiAutomatorTestCase;

public class Server extends UiAutomatorTestCase {
  public void testServer() throws Exception {
    new ServerCore().serve(bridgeAutomation(), "/data/local/tmp");
  }

  private UiAutomation bridgeAutomation() throws Exception {
    Object dev = getUiDevice();
    java.lang.reflect.Method m = dev.getClass().getDeclaredMethod("getAutomatorBridge");
    m.setAccessible(true);
    Object bridge = m.invoke(dev);
    java.lang.reflect.Field f = null;
    for (Class<?> c = bridge.getClass(); c != null && f == null; c = c.getSuperclass()) {
      try { f = c.getDeclaredField("mUiAutomation"); } catch (NoSuchFieldException ignored) {}
    }
    if (f == null) throw new NoSuchFieldException("mUiAutomation");
    f.setAccessible(true);
    UiAutomation ua = (UiAutomation) f.get(bridge);
    if (ua == null) throw new IOException("UiAutomation unavailable");
    return ua;
  }
}
