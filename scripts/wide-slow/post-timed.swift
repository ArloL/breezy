// Posts one of the owner's reference strokes into the front app as fresh events made from its recorded ones, at their
// times, each moved by dx, dy and the cursor warped to it first, as a pinch zooms about the cursor: a scroll's point
// deltas and phases, a gesture's type, magnification and phase. The recorded events posted as they are reach nothing
// in Firefox, even with their window and process cleared (the spike in
// docs/superpowers/specs/2026-11-11-breezy-native-reference-2-design.md). Needs Accessibility for the posting app.
// Says when it posted the first scroll that moves, in ms on the wall clock, and how late its latest post was against the
// stroke's own times: a late post reads as the browser's doing in the page's frames (#353).
//   swiftc -O scripts/post-stroke.swift -o build/post-stroke && build/post-stroke <stroke.json> <dx> <dy>
import Foundation
import CoreGraphics
let a = CommandLine.arguments
let s = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: a[1]))) as! [String: Any]
let dx = Double(a[2])!, dy = Double(a[3])!
let raw = s["raw"] as! [[String]]
// warmed up before its clock starts, with an event made, the cursor at the stroke's first point and an empty event
// posted: cold, the first event took 15 to 29 ms to make and 6 to 9 more to post, and those due meanwhile followed at
// once, which read as Firefox holding a gesture's first 50 ms (#353)
if let d = raw.first.flatMap({ Data(base64Encoded: $0[1]) }), let e = CGEvent(withDataAllocator: nil, data: d as CFData) {
  _ = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: 0, wheel2: 0, wheel3: 0)
  CGWarpMouseCursorPosition(CGPoint(x: e.location.x + dx, y: e.location.y + dy))
  CGEvent(source: nil)?.post(tap: .cghidEventTap)
}
let noWarp = ProcessInfo.processInfo.environment["NOWARP"] != nil
let tapAt: CGEventTapLocation = ProcessInfo.processInfo.environment["TAP"] == "session" ? .cgSessionEventTap : .cghidEventTap
var times = ""
let t0 = Date()
var posted = 0, kinds: [String: Int] = [:], magnified = 0.0, moved = 0.0, late = 0.0
func field(_ n: UInt32) -> CGEventField { CGEventField(rawValue: n)! }
for r in raw {
  let t = Double(r[0])! / 1000
  guard let data = Data(base64Encoded: r[1]), let e = CGEvent(withDataAllocator: nil, data: data as CFData) else { continue }
  let at = CGPoint(x: e.location.x + dx, y: e.location.y + dy)
  var out: CGEvent?, moves = false
  switch e.type.rawValue {
  case 22:
    let f = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                    wheel1: Int32(e.getIntegerValueField(.scrollWheelEventPointDeltaAxis1)), wheel2: Int32(e.getIntegerValueField(.scrollWheelEventPointDeltaAxis2)), wheel3: 0)!
    f.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
    f.setIntegerValueField(.scrollWheelEventScrollPhase, value: e.getIntegerValueField(.scrollWheelEventScrollPhase))
    f.setIntegerValueField(.scrollWheelEventMomentumPhase, value: e.getIntegerValueField(.scrollWheelEventMomentumPhase))
    out = f; kinds["scroll", default: 0] += 1
    // a scroll in phase only, fingers resting or lifting, reaches no page: those that move must
    if f.getIntegerValueField(.scrollWheelEventPointDeltaAxis1) != 0 || f.getIntegerValueField(.scrollWheelEventPointDeltaAxis2) != 0 { kinds["scroll moved", default: 0] += 1; moves = true }
  case 29:
    let f = CGEvent(source: nil)!
    f.type = CGEventType(rawValue: 29)!
    for n: UInt32 in [110, 132] { f.setIntegerValueField(field(n), value: e.getIntegerValueField(field(n))) }
    f.setDoubleValueField(field(113), value: e.getDoubleValueField(field(113)))
    magnified += e.getDoubleValueField(field(113))
    out = f; kinds["gesture \(e.getIntegerValueField(field(110)))", default: 0] += 1
  default: kinds["other \(e.type.rawValue)", default: 0] += 1
  }
  guard let out else { continue }
  let wait = t - Date().timeIntervalSince(t0)
  if wait > 0 { Thread.sleep(forTimeInterval: wait) }
  out.flags = []
  out.location = at
  let t1 = Date().timeIntervalSince(t0)
  if !noWarp { CGWarpMouseCursorPosition(at) }
  let t2 = Date().timeIntervalSince(t0)
  out.post(tap: tapAt)
  let t3 = Date().timeIntervalSince(t0)
  times += String(format: "%.3f %.3f %.3f %.3f %d\n", t * 1000, t1 * 1000, (t2 - t1) * 1000, (t3 - t2) * 1000, moves ? 1 : 0)
  late = max(late, (Date().timeIntervalSince(t0) - t) * 1000)
  if moves && moved == 0 { moved = Date().timeIntervalSince1970 * 1000 }
  posted += 1
}
print("posted \(posted) of \(raw.count): \(kinds.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " ")), magnification \(magnified), first move at \(String(format: "%.1f", moved)), late by \(String(format: "%.1f", late)) ms")
if let f = ProcessInfo.processInfo.environment["TIMES"] { try! times.write(toFile: f, atomically: true, encoding: .utf8) }
