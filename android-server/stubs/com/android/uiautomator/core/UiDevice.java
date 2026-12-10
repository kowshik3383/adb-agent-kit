package com.android.uiautomator.core;

public class UiDevice {
  public static UiDevice getInstance(android.app.Instrumentation instrumentation) { return null; }
  public boolean click(int x, int y) { return false; }
  public boolean swipe(int startX, int startY, int endX, int endY, int steps) { return false; }
  public boolean pressKeyCode(int keyCode) { return false; }
  public void dumpWindowHierarchy(java.lang.String path) {}
  public void waitForIdle(long timeout) {}
  public int getDisplayWidth() { return 0; }
  public int getDisplayHeight() { return 0; }
  public boolean takeScreenshot(java.io.File storePath) { return false; }
  public boolean wakeUp() { return false; }
}
