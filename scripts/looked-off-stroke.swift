// Makes a stroke for -BreezyReplay and the reference app of a stretch of a "That Looked Off" recording, which keeps no
// raw events: each frame's summed deltas, magnification and phases, put into a scroll event of the owner's pans or a
// magnify event of his pinches, as scripts/edge-strokes.swift does. Only numbers leave the recording.
//   swift scripts/looked-off-stroke.swift <looked-off.json> <from s> <to s> <name> <out.json> [steadyX,steadyY] [--pinch-from <zoom>]
// The view starts where the stretch's first frame has it, against the board's top left without what the view showed
// (steadyX, steadyY; the name must begin with edge-, as Replay.start reads it). --pinch-from begins the stroke with a
// pinch from that zoom to the first frame's, which grows the board as the pinch the stretch began in had.
import AppKit

let a = CommandLine.arguments
func json(_ path: String) -> [String: Any] { try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path))) as! [String: Any] }
let rec = json(a[1]), from = Double(a[2])!, to = Double(a[3])!, name = a[4], out = a[5]
let steady = a.count > 6 && !a[6].hasPrefix("--") ? a[6].split(separator: ",").map { Double($0)! } : [0, 0]
let pinchFrom = a.firstIndex(of: "--pinch-from").map { Double(a[$0 + 1])! }
let track = rec["frames"] as! [String: Any], fields = track["fields"] as! [String], all = track["rows"] as! [[Any]]
func ix(_ k: String) -> Int { fields.firstIndex(of: k)! }
func n(_ r: [Any], _ k: String) -> Double { (r[ix(k)] as? Double) ?? 0 }
let t00 = n(all[0], "t")
let rows = all.filter { (from...to).contains((n($0, "t") - t00) / 1000) }
let dir = "scripts/reference-strokes/"
let pan = json(dir + "pans/pan-flick-2.json"), pinch = json(dir + "pinches/pinch-out-slow-1.json")
func event(_ b64: String) -> CGEvent { CGEvent(withDataAllocator: nil, data: Data(base64Encoded: b64)! as CFData)! }
func field(_ k: UInt32) -> CGEventField { CGEventField(rawValue: k)! }
let wheelTemplate = event((pan["raw"] as! [[String]])[0][1])
let magnifyTemplate = (pinch["raw"] as! [[String]]).map { event($0[1]) }.first { $0.type.rawValue == 29 && $0.getIntegerValueField(field(110)) == 8 }!
let window = pan["window"] as! [Double]

var raw: [[String]] = []
var at = CGPoint.zero
func keep(_ t: Double, _ e: CGEvent) {
  e.location = at
  raw.append([String((t * 100).rounded() / 100), (e.data! as Data).base64EncodedString()])
}
/// A scroll event with CGEvent's phases: 1 began, 2 changed, 4 ended, 8 cancelled, 128 may begin; momentum 1, 2, 3.
func wheel(_ t: Double, _ dx: Double, _ dy: Double, phase: Int64, momentum: Int64) {
  let c = wheelTemplate.copy()!
  for (axis, d) in [(0, dy), (1, dx)] as [(UInt32, Double)] {
    c.setIntegerValueField(field(11 + axis), value: Int64(d / 10))
    c.setDoubleValueField(field(93 + axis), value: d / 10)
    c.setIntegerValueField(field(96 + axis), value: Int64(d))
    for k in [175, 177] as [UInt32] { c.setDoubleValueField(field(k + axis), value: 0) }
  }
  c.setIntegerValueField(field(99), value: phase)
  c.setIntegerValueField(field(123), value: momentum)
  keep(t, c)
}
/// A magnify event in phase 1 began, 2 changed or 4 ended.
func magnify(_ t: Double, _ m: Double, phase: Int64) {
  let c = magnifyTemplate.copy()!
  c.setDoubleValueField(field(113), value: m)
  c.setIntegerValueField(field(132), value: phase)
  keep(t, c)
}

let first = rows[0]
// the pointer in the view, under the reference's title bar and Breezy's toolbar alike
func point(_ r: [Any]) -> CGPoint { CGPoint(x: window[0] + n(r, "px"), y: window[1] + 80 + n(r, "py")) }
at = point(first)
var lead = 0.0
if let z0 = pinchFrom {
  // 12 steps of 8 ms, then the stretch's own pinch goes on
  // the first frame's zoom has its own magnification in it already
  let z1 = n(first, "zoom") / (1 + n(first, "magnify")), steps = 12, m = pow(z1 / z0, 1 / Double(steps)) - 1
  magnify(0, 0, phase: 1)
  for k in 1...steps { magnify(Double(k) * 8, m, phase: 2) }
  lead = Double(steps + 1) * 8
}
var fingers = false, coasting = false, pinching = pinchFrom != nil
var lastPhase = 0.0, lastMomentum = n(first, "momentumPhase") == 8 ? 8.0 : 0
for r in rows {
  var t = n(r, "t") - n(first, "t") + lead
  func next() -> Double { t += 0.5; return t - 0.5 }
  at = point(r)
  let dx = n(r, "wheelDX"), dy = n(r, "wheelDY"), ph = n(r, "wheelPhase"), mo = n(r, "momentumPhase"), m = n(r, "magnify"), g = n(r, "gesture")
  let moved = dx != 0 || dy != 0
  // the fingers' scroll: a phase is held from frame to frame, so an event is a delta or a phase that changed
  if ph == 32, lastPhase != 32 { wheel(next(), 0, 0, phase: 128, momentum: 0) }
  if ph == 16, lastPhase != 16 { wheel(next(), 0, 0, phase: 8, momentum: 0); fingers = false }
  if [1, 2, 4].contains(ph), moved || ph != lastPhase {
    if coasting { wheel(next(), 0, 0, phase: 0, momentum: 3); coasting = false }
    if !fingers { wheel(next(), ph == 1 ? dx : 0, ph == 1 ? dy : 0, phase: 1, momentum: 0); fingers = true }
    if ph != 1, moved || ph == 4 { wheel(next(), dx, dy, phase: 2, momentum: 0) }
  }
  if ph == 8 {
    if moved {
      if !fingers { wheel(next(), 0, 0, phase: 1, momentum: 0) }
      wheel(next(), dx, dy, phase: 2, momentum: 0)
      fingers = true
    }
    if fingers { wheel(next(), 0, 0, phase: 4, momentum: 0); fingers = false }
  }
  // momentum, whose events have no phase: a frame that held the lift and momentum's begin shows only the latter
  if ph == 0, [1, 4].contains(mo), moved || mo != lastMomentum {
    if fingers { wheel(next(), 0, 0, phase: 4, momentum: 0); fingers = false }
    wheel(next(), dx, dy, phase: 0, momentum: coasting ? 2 : 1)
    coasting = true
  }
  if ph == 0, mo == 8, lastMomentum != 8 || moved {
    if fingers { wheel(next(), 0, 0, phase: 4, momentum: 0); fingers = false }
    if moved { wheel(next(), dx, dy, phase: 0, momentum: coasting ? 2 : 1); coasting = true }
    if coasting { wheel(next(), 0, 0, phase: 0, momentum: 3); coasting = false }
  }
  // the pinch: 1 a begin, 2 changes, 3 its end
  if g == 1 || (g == 2 && !pinching) {
    if !pinching { magnify(next(), 0, phase: 1); pinching = true }
    if m != 0 { magnify(next(), m, phase: 2) }
  } else if g == 2, m != 0 {
    magnify(next(), m, phase: 2)
  } else if g == 3 {
    if !pinching { magnify(next(), 0, phase: 1) }
    if m != 0 { magnify(next(), m, phase: 2) }
    magnify(next(), 0, phase: 4)
    pinching = false
  }
  (lastPhase, lastMomentum) = (ph, mo)
}
let end = n(rows.last!, "t") - n(first, "t") + lead + 8
if fingers { wheel(end, 0, 0, phase: 4, momentum: 0) }
if coasting { wheel(end, 0, 0, phase: 0, momentum: 3) }
if pinching { magnify(end, 0, phase: 4) }

let z = pinchFrom ?? n(first, "zoom")
// a pinch about the pointer keeps the board point under it: where the view was at the zoom it began from
let px = n(first, "px"), py = n(first, "py"), z1 = n(first, "zoom")
let camX = n(first, "camX") + px / z1 - px / z, camY = n(first, "camY") + py / z1 - py / z
let kept = rows.map { r in r.enumerated().map { i, v -> Any in i == 0 ? ((v as! Double) - n(first, "t") + lead) : v } }
let stroke: [String: Any] = [
  "schema": 1, "origin": 0, "dropped": 0, "entries": [], "start": [z, camX - steady[0], camY - steady[1]], "window": window, "raw": raw,
  "frames": ["fields": fields, "rows": kept], "context": ["app": "looked-off", "name": name, "from": "\(from)-\(to)"],
]
try! JSONSerialization.data(withJSONObject: stroke, options: [.sortedKeys]).write(to: URL(fileURLWithPath: out))
print("\(out): \(raw.count) events of \(rows.count) frames, start \(stroke["start"]!)")
