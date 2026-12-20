package de.k5d.breezy.ime;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;

/** One PNG of one pixel, as a keyboard's picture or a copied one. */
public class Picture extends ContentProvider {
  static final Uri URI = Uri.parse("content://de.k5d.breezy.ime/picture.png");
  private static final byte[] PNG = Base64.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", Base64.DEFAULT);

  @Override public boolean onCreate() { return true; }
  @Override public String getType(Uri uri) { return "image/png"; }
  @Override public ParcelFileDescriptor openFile(Uri uri, String mode) {
    try {
      ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
      try (ParcelFileDescriptor.AutoCloseOutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) { out.write(PNG); }
      return pipe[0];
    } catch (java.io.IOException e) { throw new RuntimeException(e); }
  }
  @Override public Cursor query(Uri uri, String[] columns, String where, String[] args, String order) {
    MatrixCursor c = new MatrixCursor(new String[] {"_display_name", "_size"});
    c.addRow(new Object[] {"picture.png", PNG.length});
    return c;
  }
  @Override public Uri insert(Uri uri, ContentValues values) { return null; }
  @Override public int delete(Uri uri, String where, String[] args) { return 0; }
  @Override public int update(Uri uri, ContentValues values, String where, String[] args) { return 0; }
}
