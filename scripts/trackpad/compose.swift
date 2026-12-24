// Makes one stroke for -BreezyReplay of parts: recorded strokes (cut, moved under another pointer, with
// modifier keys), a mouse's wheel in steps, a press dragged, a wait. Compile once:
//   swiftc -O scripts/trackpad/compose.swift -o build/tp/compose;  build/tp/compose <spec.json> <out.json>
// Spec: {"name", "zoom", "context": {"resizeAt": ms, "resizeTo": "WxH" or "full"} for a build with resize-plant.patch, "at": [x, y] world pt from the board's top left, "origin": [ox, oy] the view's top left in the
// recorded window, "parts": [...]}; each part may have "gap" (ms after the last part's end), "pointer" [x, y] in view pt
// and "flags" ("shift", "cmd"):
//   {"stroke": path, "until": ms}   {"wheel": [dx, dy], "n": steps, "every": ms}
//   {"drag": [[x, y], ...] view pt, "ms": per leg, "hold": ms before the release, "keep": true for no release, "resume": true for no press}   {"wait": ms}
import AppKit

let a = CommandLine.arguments
func json(_ path: String) -> [String: Any] { try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path))) as! [String: Any] }
func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }
let spec = json(a[1]), parts = spec["parts"] as! [[String: Any]]
let window: [Double] = [0, 33, 1512, 981]
let origin = (spec["origin"] as? [NSNumber])?.map(\.doubleValue) ?? [0, 80]
func field(_ k: UInt32) -> CGEventField { CGEventField(rawValue: k)! }
func screen(_ p: [Double]) -> CGPoint { CGPoint(x: window[0] + origin[0] + p[0], y: window[1] + origin[1] + p[1]) }
func flags(_ s: String?) -> CGEventFlags {
  var f: CGEventFlags = []
  if s?.contains("shift") == true { f.insert(.maskShift) }
  if s?.contains("cmd") == true { f.insert(.maskCommand) }
  return f
}

var raw: [[String]] = [], now = 0.0
func keep(_ t: Double, _ e: CGEvent) { raw.append([String((t * 100).rounded() / 100), (e.data! as Data).base64EncodedString()]) }

for p in parts {
  now += num(p["gap"]) ?? 0
  let pointer = (p["pointer"] as? [NSNumber])?.map(\.doubleValue), mods = flags(p["flags"] as? String)
  if let w = num(p["wait"]) { now += w; continue }
  if let path = p["stroke"] as? String {
    let s = json(path), events = (s["raw"] as! [[String]]).map { (Double($0[0])!, CGEvent(withDataAllocator: nil, data: Data(base64Encoded: $0[1])! as CFData)!) }
    let until = num(p["until"]) ?? .infinity
    let t0 = events[0].0, first = events[0].1.location
    let shift = pointer.map { let q = screen($0); return CGPoint(x: q.x - first.x, y: q.y - first.y) } ?? .zero
    var last = now, lastWheel: CGEvent?, pinching: CGEvent?
    for (t, e) in events where t - t0 <= until {
      e.location = CGPoint(x: e.location.x + shift.x, y: e.location.y + shift.y)
      if !mods.isEmpty { e.flags = e.flags.union(mods) }
      if e.type == .scrollWheel { lastWheel = e }
      if e.type.rawValue == 29, e.getIntegerValueField(field(110)) == 8 {
        let ph = e.getIntegerValueField(field(132))
        pinching = ph == 4 || ph == 8 ? nil : e
      }
      last = now + t - t0
      keep(last, e)
    }
    // a stroke cut short ends as fingers put down would end it: the fingers' scroll, momentum, the pinch
    if until.isFinite {
      if let w = lastWheel?.copy() {
        let ph = w.getIntegerValueField(field(99)), mo = w.getIntegerValueField(field(123))
        for k in [11, 12, 96, 97] as [UInt32] { w.setIntegerValueField(field(k), value: 0) }
        for k in [93, 94, 175, 176, 177, 178] as [UInt32] { w.setDoubleValueField(field(k), value: 0) }
        if [1, 2].contains(ph) { w.setIntegerValueField(field(99), value: 4); last += 1; keep(last, w) }
        if [1, 2].contains(mo) { w.setIntegerValueField(field(123), value: 3); last += 1; keep(last, w) }
      }
      if let m = pinching?.copy() {
        m.setDoubleValueField(field(113), value: 0); m.setIntegerValueField(field(132), value: 4); last += 1; keep(last, m)
      }
    }
    now = last
  }
  if let d = (p["wheel"] as? [NSNumber])?.map(\.int32Value) {
    let n = Int(num(p["n"]) ?? 1), every = num(p["every"]) ?? 100
    for i in 0..<n {
      let e = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: d[1], wheel2: d[0], wheel3: 0)!
      e.location = screen(pointer ?? [700, 400]); e.flags = mods
      keep(now + Double(i) * every, e)
    }
    now += Double(n - 1) * every
  }
  if let path = (p["drag"] as? [[NSNumber]])?.map({ $0.map(\.doubleValue) }) {
    let leg = num(p["ms"]) ?? 400
    func mouse(_ type: CGEventType, _ at: [Double]) {
      let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: screen(at), mouseButton: .left)!
      e.setIntegerValueField(.mouseEventClickState, value: 1); e.flags = mods
      keep(now, e)
    }
    if p["resume"] as? Bool != true { mouse(.leftMouseDown, path[0]) }
    for (from, to) in zip(path, path.dropFirst()) {
      let steps = max(1, Int(leg / 8))
      for i in 1...steps {
        now += leg / Double(steps)
        let f = Double(i) / Double(steps)
        mouse(.leftMouseDragged, [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f])
      }
    }
    // held at the last place: more of the same, as a hand's tremor sends
    let hold = num(p["hold"]) ?? 0
    for _ in 0..<Int(hold / 16) { now += 16; mouse(.leftMouseDragged, path.last!) }
    if p["keep"] as? Bool != true { now += 8; mouse(.leftMouseUp, path.last!) }
  }
}
let at = (spec["at"] as! [NSNumber]).map(\.doubleValue)
let stroke: [String: Any] = [
  "schema": 1, "origin": 0, "dropped": 0, "entries": [], "start": [num(spec["zoom"])!, at[0], at[1]], "window": window, "raw": raw, "frames": ["fields": [String](), "rows": [[Double]]()],
  "context": ["app": "trackpad", "name": spec["name"] as! String].merging(spec["context"] as? [String: String] ?? [:]) { $1 },
]
try! JSONSerialization.data(withJSONObject: stroke, options: [.sortedKeys]).write(to: URL(fileURLWithPath: a[2]))
