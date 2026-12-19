import CoreGraphics
import Foundation

/// One stroke of touches on the UIKit reference app, as the Mac's keeps a trackpad's (Reference/FrameWriter.swift): a
/// frame track with scripts/frames/fields.json's common fields, and each touch that made it. Times in ms from the first
/// touch's own; it ends once no finger is down, 1.5 s after the last touch, with the view still for 100 ms.
struct TouchWriter {
  static let fields = [
    "t", "zoom", "camX", "camY", "viewW", "viewH", "boardX", "boardY", "boardW", "boardH", "px", "py", "f1x", "f1y", "f2x", "f2y",
    "wheelDX", "wheelDY", "wheelPhase", "momentumPhase", "magnify", "gesture",
  ]

  struct Shown: Equatable {
    var zoom: Double
    var cam: CGPoint
    var view: CGSize
    var board: CGRect
  }

  enum Phase: String, Codable { case down, move, up, cancel }

  /// A touch in view points.
  struct Touch: Codable, Equatable {
    var t: Double
    var finger: Int
    var phase: Phase
    var x: Double
    var y: Double
  }

  struct Track: Codable, Equatable {
    var fields: [String]
    var rows: [[Double?]]
    /// When the first touch was made, on the rows' clock: 0, as they count from it.
    var touched = 0.0
  }

  /// A recording as web/flight.ts's, with no entries.
  struct Stroke: Codable {
    var schema = 1
    var origin = 0.0
    var dropped = 0
    var context: [String: String]
    var entries: [[String]] = []
    var frames: Track
    var touches: [Touch]
  }

  let name: String
  private var t0: Double?
  private var rows: [[Double?]] = []
  private var touches: [Touch] = []
  private var fingers: [(id: Int, at: CGPoint)] = []
  private var middle = CGPoint.zero
  private var spread: Double?
  private var gesture = 0.0
  private var still: (since: Double, shown: Shown)?
  private var before: (t: Double, shown: Shown)?

  init(name: String) { self.name = name }

  private func ms(_ t: Double) -> Double { ((t - (t0 ?? t)) * 1e4).rounded() / 10 }

  /// A touch `id` at time `t`, in s on the frames' clock.
  mutating func touch(t: Double, id: Int, phase: Phase, at p: CGPoint) {
    if t0 == nil {
      guard phase == .down else { return }
      t0 = t
    }
    touches.append(Touch(t: ms(t), finger: id, phase: phase, x: p.x, y: p.y))
    switch phase {
    case .down: fingers.append((id, p))
    case .move: if let i = fingers.firstIndex(where: { $0.id == id }) { fingers[i].at = p }
    case .up, .cancel: fingers.removeAll { $0.id == id }
    }
    if fingers.count != 2 { spread = nil }
  }

  private func row(_ t: Double, _ s: Shown, magnify: Double) -> [Double?] {
    let b = s.board, f = fingers.prefix(2).map(\.at), one = f.first, two = f.count > 1 ? f[1] : nil
    return [t, s.zoom, s.cam.x, s.cam.y, s.view.width, s.view.height, b.minX, b.minY, b.width, b.height, middle.x, middle.y,
            one.map { Double($0.x) }, one.map { Double($0.y) }, two.map { Double($0.x) }, two.map { Double($0.y) }, 0, 0, 0, 0, magnify, gesture]
  }

  /// Adds a frame, `zooming` while the scroll view's pinch is under way, which it stays with one finger left; gives the
  /// stroke once it has ended.
  mutating func frame(t: Double, shown s: Shown, zooming: Bool) -> Stroke? {
    guard t0 != nil else {
      before = (t, s)
      return nil
    }
    let now = ms(t)
    let f = fingers.prefix(2).map(\.at)
    if f.count == 2 { middle = CGPoint(x: (f[0].x + f[1].x) / 2, y: (f[0].y + f[1].y) / 2) } else if let p = f.first { middle = p }
    if rows.isEmpty, let before { rows.append(row(ms(before.t), before.shown, magnify: 0).enumerated().map { (10...15).contains($0.offset) ? nil : $0.element }) }
    var magnify = 0.0
    if f.count == 2 {
      let d = max(1, hypot(f[0].x - f[1].x, f[0].y - f[1].y))
      if let spread { magnify = d / spread - 1 }
      spread = d
    }
    // began 1, changed 2, ended 3, as the Mac's and the web's
    gesture = zooming && f.count == 2 ? (gesture == 1 || gesture == 2 ? 2 : 1) : (gesture == 1 || gesture == 2 ? 3 : 0)
    rows.append(row(now, s, magnify: magnify))
    if still?.shown != s { still = (now, s) }
    guard fingers.isEmpty, now - touches.last!.t >= 1500, now - still!.since >= 100 else { return nil }
    return Stroke(context: ["app": "uikit", "name": name], frames: Track(fields: Self.fields, rows: rows), touches: touches)
  }
}
