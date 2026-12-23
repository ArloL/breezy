import Foundation

/// How far the Mac's board reaches: its cards and lanes and a margin round them, whatever the view showed. The web's
/// board takes in what its view showed (web/camera.ts, Tests/Fixtures/board.json), as the Mac's did until 2612.0.270:
/// zoomed out, that board was the view and a scroller's width, every pan ended at its edge, and AppKit there leaps a
/// flick onto the edge, ends no scroll its bounce leaves short of it, so starts no pinch, and its knobs had to be faked.
public enum BoardBounds {
  /// What `rects` span; an empty board spans its origin.
  public static func extent(_ rects: [Rect]) -> Rect {
    guard var r = rects.first else { return Rect(x: 0, y: 0, w: 0, h: 0) }
    for o in rects.dropFirst() { r = r.union(o) }
    return r
  }

  /// How far the board reaches past its outermost card or lane, in board points: the longer side of a view `w` by `h`
  /// at `leastZoom`, so that a view showing any of them, at any zoom, is a view's length from the edge at most zooms and
  /// never past it.
  public static func margin(w: Double, h: Double, leastZoom: Double) -> Double { (max(w, h) / leastZoom).rounded(.up) }

  /// The board: `content` and `margin` round it, and `shown`, what a view put past that shows, as where it was left
  /// before its cards moved away; out to whole points, which a view's frame keeps exactly.
  public static func board(_ content: Rect, margin m: Double, shown: Rect? = nil) -> Rect {
    let b = Rect(x: content.x - m, y: content.y - m, w: content.w + 2 * m, h: content.h + 2 * m)
    return (shown.map(b.union) ?? b).outward
  }
}

extension Rect {
  public func union(_ o: Rect) -> Rect {
    let x0 = min(x, o.x), y0 = min(y, o.y)
    return Rect(x: x0, y: y0, w: max(x + w, o.x + o.w) - x0, h: max(y + h, o.y + o.h) - y0)
  }

  /// The least rect on whole points that holds this one. An edge within rounding error of a whole point is on it: a
  /// union's far edge, x + w, comes back from its own sum a hair past the point it was.
  public var outward: Rect {
    func whole(_ v: Double, _ r: FloatingPointRoundingRule) -> Double { abs(v - v.rounded()) < 1e-9 ? v.rounded() : v.rounded(r) }
    let x0 = whole(x, .down), y0 = whole(y, .down)
    return Rect(x: x0, y: y0, w: whole(x + w, .up) - x0, h: whole(y + h, .up) - y0)
  }
}
