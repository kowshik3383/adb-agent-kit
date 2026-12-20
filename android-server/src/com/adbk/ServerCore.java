package com.adbk;

import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityEvent;
import java.util.concurrent.TimeoutException;
import android.app.UiAutomation;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;

import android.view.KeyEvent;
import android.view.KeyCharacterMap;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

public final class ServerCore {
  private static final String MAGIC = "ADBK/1";
  private UiAutomation automation;
  private Socket socket;
  private DataInputStream in;
  private DataOutputStream out;
  private String token;

  public void serve(UiAutomation session, String directory) throws Exception {
    if (session == null) throw new IOException("UiAutomation unavailable");
    automation = session;
    token = randomToken();
    ServerSocket ss = null;
    int port = 0;
    for (int p = 7474; p < 7500; p++) {
      try {
        ss = new ServerSocket(p, 1, InetAddress.getByName("127.0.0.1"));
        port = p;
        break;
      } catch (IOException ignored) {
      }
    }
    if (ss == null) throw new IOException("no free port");
    writeText(directory + "/adbk-server.token", token);
    writeText(directory + "/adbk-server.port", Integer.toString(port));
    ss.setSoTimeout(120000);
    try {
      socket = ss.accept();
      socket.setTcpNoDelay(true);
      in = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
      out = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream()));
      writeLine(MAGIC);
      String auth = readLine();
      if (!token.equals(auth)) {
        respond("bad token");
        return;
      }
      writeLine("READY");
      loop();
    } finally {
      try { ss.close(); } catch (Exception ignored) {}
      try { if (socket != null) socket.close(); } catch (Exception ignored) {}
      new File(directory + "/adbk-server.port").delete();
      new File(directory + "/adbk-server.token").delete();
    }
  }

  private void loop() throws Exception {
    while (true) {
      String line = readLine();
      if (line == null) return;
      if (line.isEmpty()) continue;
      int sp = line.indexOf(' ');
      String cmd = sp < 0 ? line : line.substring(0, sp);
      String arg = sp < 0 ? "" : line.substring(sp + 1);
      try {
        if (cmd.equals("ping")) {
          respond("pong");
        } else if (cmd.equals("size")) {
          Rect r = boundsOfRoot();
          respond(r.width() + "x" + r.height());
        } else if (cmd.equals("snap")) {
          snapshotResponse(arg);
        } else if (cmd.equals("tap")) {
          int[] p = ints(arg, 2);
          if (arg.endsWith(" verified")) tap(p[0], p[1], 24, false);
          else tap(p[0], p[1], 50);
          respond("ok");
        } else if (cmd.equals("dtap")) {
          int[] p = ints(arg, 2);
          tap(p[0], p[1], 40);
          sleep(80);
          tap(p[0], p[1], 40);
          respond("ok");
        } else if (cmd.equals("long")) {
          int[] p = ints(arg, 3);
          tap(p[0], p[1], Math.max(100, p[2]));
          respond("ok");
        } else if (cmd.equals("swipe")) {
          int[] p = ints(arg, 5);
          swipe(p[0], p[1], p[2], p[3], Math.max(1, p[4]));
          respond("ok");
        } else if (cmd.equals("key")) {
          pressKey(Integer.parseInt(arg.trim()));
          respond("ok");
        } else if (cmd.equals("type")) {
          typeText(decodeText(arg));
          respond("ok");
        } else if (cmd.equals("settle")) {
          int[] p = ints(arg, 3);
          respond(settle(p[0], p[1], p[2] != 0));
        } else if (cmd.equals("idle")) {
          long global = arg.trim().isEmpty() ? 3000 : Long.parseLong(arg.trim());
          automation.waitForIdle(200, global);
          respond("ok");
        } else if (cmd.equals("shot")) {
          screenshot(arg);
        } else if (cmd.equals("quit")) {
          respond("bye");
          return;
        } else {
          respond("unknown " + cmd);
        }
      } catch (Throwable e) {
        String msg = e.getClass().getSimpleName() + ": " + e.getMessage();
        respond("ERR " + msg);
      }
    }
  }

  // executeAndWaitForEvent needs an action. The client already dispatched
  // the mutation, so never repeat it while waiting for the destination.
  private String settle(int quiet, int budget, boolean waitForChange) throws Exception {
    if (quiet < 0 || budget < 1) throw new IOException("invalid settle interval");
    long deadline = SystemClock.uptimeMillis() + budget;
    if (waitForChange) {
      // Bound the wait in case a transition occurred between client requests.
      long window = Math.min(250L, Math.max(0L, budget - quiet - 1L));
      if (window > 0) {
        try {
          AccessibilityEvent event = automation.executeAndWaitForEvent(() -> {}, e -> true, window);
          event.recycle();
        } catch (TimeoutException missed) { /* recheck the actual hierarchy */ }
      }
    }
    // UiAutomation may count quiet time before the command started. Require
    // the requested observation window even when no event has arrived yet.
    long remaining = deadline - SystemClock.uptimeMillis();
    if (remaining > 0 && quiet > 0) SystemClock.sleep(Math.min(quiet, remaining));
    remaining = deadline - SystemClock.uptimeMillis();
    boolean idle = remaining > 0;
    if (idle && quiet > 0) {
      try { automation.waitForIdle(quiet, remaining); }
      catch (TimeoutException busy) { idle = false; }
    }
    return (idle ? "idle\n" : "busy\n") + snapshotXml();
  }

  private Rect boundsOfRoot() throws Exception {
    AccessibilityNodeInfo root = waitForRoot(2000);
    Rect r = new Rect();
    root.getBoundsInScreen(r);
    if (r.isEmpty()) {
      r.right = 1080;
      r.bottom = 1920;
    }
    return r;
  }

  private AccessibilityNodeInfo waitForRoot(long timeoutMs) throws Exception {
    long end = System.currentTimeMillis() + timeoutMs;
    for (;;) {
      AccessibilityNodeInfo root = automation.getRootInActiveWindow();
      if (root != null) return root;
      if (System.currentTimeMillis() >= end) throw new IOException("no accessibility root (is the screen off or the keyguard up?)");
      sleep(50);
    }
  }

  private String snapshotXml() throws Exception {
    AccessibilityNodeInfo root = waitForRoot(3000);
    StringBuilder sb = new StringBuilder(96 * 1024);
    sb.append("<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation=\"0\">");
    int[] count = new int[] { 0 };
    dumpNode(root, sb, 0, count);
    sb.append("</hierarchy>");
    return sb.toString();
  }

  private void dumpNode(AccessibilityNodeInfo n, StringBuilder sb, int depth, int[] count) {
    if (n == null || depth > 80 || count[0] > 5000) return;
    count[0]++;
    Rect b = new Rect();
    n.getBoundsInScreen(b);
    String text = n.getText() == null ? "" : n.getText().toString();
    String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString();
    String id = n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName();
    String cls = n.getClassName() == null ? "" : n.getClassName().toString();
    String pkg = n.getPackageName() == null ? "" : n.getPackageName().toString();
    sb.append("<node")
      .append(" class=\"").append(xml(cls)).append('"')
      .append(" text=\"").append(xml(text)).append('"')
      .append(" resource-id=\"").append(xml(id)).append('"')
      .append(" content-desc=\"").append(xml(desc)).append('"')
      .append(" package=\"").append(xml(pkg)).append('"')
      .append(" checkable=\"").append(n.isCheckable()).append('"')
      .append(" checked=\"").append(n.isChecked()).append('"')
      .append(" clickable=\"").append(n.isClickable()).append('"')
      .append(" enabled=\"").append(n.isEnabled()).append('"')
      .append(" scrollable=\"").append(n.isScrollable()).append('"')
      .append(" focused=\"").append(n.isFocused()).append('"')
      .append(" bounds=\"[").append(b.left).append(',').append(b.top).append("][")
      .append(b.right).append(',').append(b.bottom).append("]\" />");
    for (int i = 0; i < n.getChildCount(); i++) {
      AccessibilityNodeInfo c = null;
      try { c = n.getChild(i); } catch (Throwable ignored) {}
      if (c != null) dumpNode(c, sb, depth + 1, count);
    }
  }

  private void inject(MotionEvent event) throws IOException {
    inject(event, true);
  }

  private void inject(MotionEvent event, boolean sync) throws IOException {
    try {
      if (!automation.injectInputEvent(event, sync)) throw new IOException("touch injection denied");
    } finally { event.recycle(); }
  }

  private void tap(int x, int y, int holdMs) throws Exception {
    tap(x, y, holdMs, true);
  }

  private void tap(int x, int y, int holdMs, boolean sync) throws Exception {
    long down = SystemClock.uptimeMillis();
    MotionEvent e = MotionEvent.obtain(down, down, MotionEvent.ACTION_DOWN, x, y, 0);
    e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    inject(e, sync);
    sleep(holdMs);
    long up = SystemClock.uptimeMillis();
    MotionEvent u = MotionEvent.obtain(down, up, MotionEvent.ACTION_UP, x, y, 0);
    u.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    inject(u, sync);
  }

  private void swipe(int x1, int y1, int x2, int y2, int durationMs) throws Exception {
    long down = SystemClock.uptimeMillis();
    int steps = Math.max(2, durationMs / 10);
    MotionEvent e = MotionEvent.obtain(down, down, MotionEvent.ACTION_DOWN, x1, y1, 0);
    e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    inject(e);
    for (int i = 1; i <= steps; i++) {
      float t = (float) i / steps;
      long when = down + (long) (durationMs * t);
      MotionEvent m = MotionEvent.obtain(down, when, MotionEvent.ACTION_MOVE, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0);
      m.setSource(InputDevice.SOURCE_TOUCHSCREEN);
      inject(m);
    }
    long up = SystemClock.uptimeMillis();
    MotionEvent u = MotionEvent.obtain(down, up, MotionEvent.ACTION_UP, x2, y2, 0);
    u.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    inject(u);
  }

  private void pressKey(int code) throws Exception {
    long down = SystemClock.uptimeMillis();
    for (int action : new int[] { KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP }) {
      KeyEvent event = new KeyEvent(down, SystemClock.uptimeMillis(), action, code, 0, 0,
          KeyCharacterMap.VIRTUAL_KEYBOARD, 0, KeyEvent.FLAG_FROM_SYSTEM, InputDevice.SOURCE_KEYBOARD);
      if (!automation.injectInputEvent(event, true)) throw new IOException("key injection denied");
    }
  }



  private void typeText(String text) throws Exception {
    AccessibilityNodeInfo root = waitForRoot(2000);
    AccessibilityNodeInfo target = findFocusedEditable(root, 0);
    if (target == null) target = findFirstEditable(root, 0);
    if (target == null) throw new IOException("no editable field");
    if (!target.isFocused()) {
      target.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
      sleep(80);
    }
    CharSequence existing = target.getText();
    String value = (existing == null ? "" : existing.toString()) + text;
    Bundle args = new Bundle();
    args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value);
    if (!target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
      throw new IOException("ACTION_SET_TEXT failed");
    }
  }

  private AccessibilityNodeInfo findFocusedEditable(AccessibilityNodeInfo n, int depth) {
    if (n == null || depth > 80) return null;
    if (n.isEditable() && n.isFocused()) return n;
    for (int i = 0; i < n.getChildCount(); i++) {
      AccessibilityNodeInfo c = null;
      try { c = n.getChild(i); } catch (Throwable ignored) {}
      AccessibilityNodeInfo found = findFocusedEditable(c, depth + 1);
      if (found != null) return found;
    }
    return null;
  }

  private AccessibilityNodeInfo findFirstEditable(AccessibilityNodeInfo n, int depth) {
    if (n == null || depth > 80) return null;
    if (n.isEditable() && n.isEnabled()) return n;
    for (int i = 0; i < n.getChildCount(); i++) {
      AccessibilityNodeInfo c = null;
      try { c = n.getChild(i); } catch (Throwable ignored) {}
      AccessibilityNodeInfo found = findFirstEditable(c, depth + 1);
      if (found != null) return found;
    }
    return null;
  }

  // Byte offsets preserve UTF-8 even when a splice falls inside a character.
  private byte[] previousTree;
  private long revision;
  private void snapshotResponse(String base) throws Exception {
    byte[] current = snapshotXml().getBytes(StandardCharsets.UTF_8);
    byte[] old = previousTree;
    if (base.isEmpty()) {
      respond(current); // unmodified ADBK/1 clients
      return;
    }
    long next = revision + 1;
    int prefix = 0, suffix = 0;
    if (old != null && base.equals(Long.toString(revision))) {
      int limit = Math.min(old.length, current.length);
      while (prefix < limit && old[prefix] == current[prefix]) prefix++;
      while (suffix < limit - prefix && old[old.length - suffix - 1] == current[current.length - suffix - 1]) suffix++;
    }
    byte[] header = ("tree " + next + " " + prefix + " " + suffix + "\n").getBytes(StandardCharsets.US_ASCII);
    int length = current.length - prefix - suffix;
    writeLine("OK " + (header.length + length));
    out.write(header);
    out.write(current, prefix, length);
    out.flush();
    revision = next;
    previousTree = current.length <= 4194304 ? current : null;
  }

  private ByteArrayOutputStream imageBuffer;
  private void screenshot(String arg) throws Exception {
    String[] parts = arg.trim().isEmpty() ? new String[0] : arg.trim().split("\\s+");
    String format = parts.length > 0 ? parts[0] : "jpeg";
    int maxWidth = parts.length > 1 ? Integer.parseInt(parts[1]) : 0;
    int quality = parts.length > 2 ? Integer.parseInt(parts[2]) : 80;
    Bitmap bmp = automation.takeScreenshot();
    if (bmp == null) throw new IOException("takeScreenshot returned null");
    try {
      if (maxWidth > 0 && bmp.getWidth() > maxWidth) {
        int h = Math.max(1, Math.round(bmp.getHeight() * (maxWidth / (float) bmp.getWidth())));
        Bitmap scaled = Bitmap.createScaledBitmap(bmp, maxWidth, h, true);
        if (bmp != scaled) bmp.recycle();
        bmp = scaled;
      }
      if (imageBuffer == null) imageBuffer = new ByteArrayOutputStream(128 * 1024);
      Bitmap.CompressFormat fmt = "png".equalsIgnoreCase(format) ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG;
      if (!bmp.compress(fmt, Math.max(1, Math.min(100, quality)), imageBuffer)) throw new IOException("image encoding failed");
      writeLine("OK " + imageBuffer.size());
      imageBuffer.writeTo(out);
      out.flush();
    } finally {
      bmp.recycle();
      if (imageBuffer != null && imageBuffer.size() <= 1048576) imageBuffer.reset();
      else imageBuffer = null;
    }
  }

  private static String xml(String s) {
    if (s == null) return "";
    StringBuilder sb = new StringBuilder(s.length() + 8);
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      switch (c) {
        case '&': sb.append("&amp;"); break;
        case '<': sb.append("&lt;"); break;
        case '>': sb.append("&gt;"); break;
        case '"': sb.append("&quot;"); break;
        case '\n': sb.append("&#10;"); break;
        case '\r': sb.append("&#13;"); break;
        default: sb.append(c);
      }
    }
    return sb.toString();
  }

  private static String decodeText(String arg) {
    if (arg.startsWith("b64:")) {
      return new String(android.util.Base64.decode(arg.substring(4), android.util.Base64.DEFAULT), StandardCharsets.UTF_8);
    }
    return arg;
  }

  private void respond(String text) throws IOException {
    respond(text.getBytes(StandardCharsets.UTF_8));
  }

  private void respond(byte[] data) throws IOException {
    writeLine("OK " + data.length);
    out.write(data);
    out.flush();
  }

  private void writeLine(String s) throws IOException {
    out.write(s.getBytes(StandardCharsets.UTF_8));
    out.write('\n');
    out.flush();
  }

  private String readLine() throws IOException {
    ByteArrayOutputStream bos = new ByteArrayOutputStream(128);
    int c;
    while ((c = in.read()) != -1) {
      if (c == '\n') return new String(bos.toByteArray(), StandardCharsets.UTF_8);
      if (c != '\r') bos.write(c);
    }
    if (bos.size() == 0) return null;
    return new String(bos.toByteArray(), StandardCharsets.UTF_8);
  }

  private static int[] ints(String arg, int n) {
    String[] parts = arg.trim().split("\\s+");
    int[] out = new int[n];
    for (int i = 0; i < n; i++) out[i] = Integer.parseInt(parts[i]);
    return out;
  }

  private static void sleep(long ms) {
    try { Thread.sleep(ms); } catch (InterruptedException ignored) {}
  }

  private static String randomToken() {
    byte[] b = new byte[16];
    new java.security.SecureRandom().nextBytes(b);
    StringBuilder sb = new StringBuilder();
    for (byte x : b) sb.append(String.format("%02x", x));
    return sb.toString();
  }

  private static void writeText(String path, String text) throws IOException {
    FileOutputStream fos = new FileOutputStream(path);
    try { fos.write(text.getBytes(StandardCharsets.UTF_8)); } finally { fos.close(); }
  }
}
