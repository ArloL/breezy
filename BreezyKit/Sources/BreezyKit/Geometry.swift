import Foundation

public enum Metrics {
  public static let grid = 24.0
  public static let cardWidth = 240.0
  public static let backWidth = 480.0
  public static let backMinHeight = 12 * grid
  /// A card with a grid either side.
  public static let laneWidth = cardWidth + 2 * grid
  public static let laneHeight = 720.0
  public static let laneMin = 4 * grid
  public static let laneHeader = 2 * grid
  /// Every card's corner, which a double-click turns.
  public static let fold = 32.0
  /// Stacked cards sit on the first grid line at least this far below the card above.
  public static let room = grid / 2
  /// Lane cards float up to this far below the lane top.
  public static let stackTop = 3 * grid
  /// The height that a loose new card finds clear below its top, as it grows while one writes: seven lines.
  public static let newCardRoom = 8 * grid
  public static let undoLimit = 100
}

public func snap(_ v: Double) -> Double { (v / Metrics.grid).rounded() * Metrics.grid }

public struct Rect: Equatable, Sendable {
  public var x: Double
  public var y: Double
  public var w: Double
  public var h: Double

  public init(x: Double, y: Double, w: Double, h: Double) {
    self.x = x
    self.y = y
    self.w = w
    self.h = h
  }

  public func intersects(_ o: Rect) -> Bool { x < o.x + o.w && o.x < x + w && y < o.y + o.h && o.y < y + h }

  /// Whether a person would say they see this in `view`: half its width, or half a card's, and a line of text show.
  func seen(in view: Rect) -> Bool {
    min(x + w, view.x + view.w) - max(x, view.x) >= min(w, Metrics.cardWidth) / 2 && min(y + h, view.y + view.h) - max(y, view.y) >= Metrics.grid
  }

  public func contains(_ px: Double, _ py: Double) -> Bool { px >= x && px <= x + w && py >= y && py <= y + h }

  /// Whether this lane takes card `c`: by its centre, or at the lane's end by its first two lines, `past` it at most, as
  /// a card that grew or was let go there hangs out of the lane until the lane grows.
  public func takes(_ c: Rect, past: Double = 0) -> Bool {
    Rect(x: x, y: y, w: w, h: h + past).contains(c.x + c.w / 2, c.y + min(c.h / 2, Metrics.grid)) || contains(c.x + c.w / 2, c.y + c.h / 2)
  }

  /// How far what `area` shows moves, the least, to bring this rect into it `pad` in from its edges, less where `area`
  /// is too small for that, 16 at least; a rect too big for it shows its left edge and its top, or its bottom with
  /// `bottom`. As the web app's revealing, held to Tests/Fixtures/reveal.json.
  public func revealShift(in area: Rect, pad: Double = 16, bottom: Bool = false) -> Vector {
    let px = min(pad, max(16, (area.w - w) / 2)), py = min(pad, max(16, (area.h - h) / 2))
    var s = Vector()
    if w + 2 * px > area.w || x < area.x + px { s.dx = area.x + px - x }
    else if x + w > area.x + area.w - px { s.dx = area.x + area.w - px - (x + w) }
    if h + 2 * py > area.h { s.dy = bottom ? area.y + area.h - py - (y + h) : area.y + py - y }
    else if y < area.y + py { s.dy = area.y + py - y }
    else if y + h > area.y + area.h - py { s.dy = area.y + area.h - py - (y + h) }
    return s
  }

  /// Where a zoom by factor `by`, asked for by a key or a menu, holds still in view `view` with `selected` selected: the
  /// middle of those at least partly in view, or on the view's edge nearest it; moved so far that what fits ends wholly
  /// in view. Nil with none in view. As the web app's zoomPoint, held to Tests/Fixtures/zoom-point.json.
  public static func zoomPoint(_ selected: [Rect], in view: Rect, by: Double) -> Point? {
    guard let r = around(selected.filter(view.intersects)) else { return nil }
    func axis(_ at: Double, _ size: Double, _ from: Double, _ room: Double) -> Double {
      let c = min(max(at + size / 2, from), from + room), end = c + (at - c) * by
      if by == 1 || size * by > room { return c }
      return c + (min(max(end, from), from + room - size * by) - end) / (1 - by)
    }
    return Point(x: axis(r.x, r.w, view.x, view.w), y: axis(r.y, r.h, view.y, view.h))
  }

  /// How far what `area` shows moves after cards, or a lane, a drop sent out of sight, as the web app's `followDrop`:
  /// they rest here and were let go at `held`, all in screen points. Nothing unless more is hidden than there, by `step`
  /// or more; else as `revealShift`, on the axes where more is, for a lane for the `whole` of it, so that of one too big
  /// the top left and title show.
  public func followDropShift(from held: Rect, in area: Rect, step: Double, whole: Bool) -> Vector {
    func stays(_ at: Double, _ size: Double, _ was: Double, _ wasSize: Double, _ from: Double, _ room: Double) -> Bool {
      func cut(_ lo: Double, _ size: Double) -> Double { max(0, from - lo) + max(0, lo + size - from - room) }
      return at <= from && at + size >= from + room || cut(at, size) < cut(was, wasSize) + step
    }
    var unseen = self
    // an axis to stay has nothing to ask for, 17 within the 16 a reveal keeps from each edge
    if stays(x, w, held.x, held.w, area.x, area.w) { (unseen.x, unseen.w) = (area.x + 17, area.w - 34) }
    if stays(y, h, held.y, held.h, area.y, area.h) { (unseen.y, unseen.h) = (area.y + 17, area.h - 34) }
    return unseen.revealShift(in: area, pad: 0) == Vector() ? Vector() : (whole ? self : unseen).revealShift(in: area)
  }

  /// The smallest rect around `rects`; nil for none.
  static func around(_ rects: [Rect]) -> Rect? {
    guard let x = rects.map(\.x).min(), let y = rects.map(\.y).min(),
          let r = rects.map({ $0.x + $0.w }).max(), let b = rects.map({ $0.y + $0.h }).max() else { return nil }
    return Rect(x: x, y: y, w: r - x, h: b - y)
  }

  /// What a view `height` tall shows of the card being written, here: all of it with 16 around, or of one too tall for
  /// that, its caret's line `line` with 16 above and below.
  public func writingRect(caret line: Rect, height: Double) -> Rect {
    var r = Rect(x: x - 16, y: y - 16, w: w + 32, h: h + 32)
    if r.h > height { (r.y, r.h) = (line.y - 16, line.h + 32) }
    return r
  }

  /// How far the view goes with the card one writes in, here before, as others' changes put it at `now`, so that it
  /// stays where it is on the screen: all the way, as the web app's camera (`App.stay`), but not while its person moves
  /// the view, nor for a card of which nothing shows in `view`.
  public func followShift(to now: Rect, in view: Rect, moving: Bool) -> Vector {
    moving || !intersects(view) ? Vector() : Vector(dx: now.x - x, dy: now.y - y)
  }

  /// This rect where it fits in `w` by `h`; in a direction it is too big for, as much of it as fits, with `part` as near
  /// its middle as this rect's ends allow.
  public func fitted(_ w: Double, _ h: Double, around part: Rect) -> Rect {
    var r = self
    if self.w > w { r.x = min(max(x, part.x + part.w / 2 - w / 2), x + self.w - w); r.w = w }
    if self.h > h { r.y = min(max(y, part.y + part.h / 2 - h / 2), y + self.h - h); r.h = h }
    return r
  }

  /// Whether the two overlap horizontally, as cards in one column of a lane do.
  public func sharesColumn(with o: Rect) -> Bool { x < o.x + o.w && o.x < x + w }

  /// The first grid line at least `Metrics.room` below this rect.
  public var lineBelow: Double { ((y + h + Metrics.room) / Metrics.grid).rounded(.up) * Metrics.grid }
}
