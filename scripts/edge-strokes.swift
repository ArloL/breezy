// Makes the edge set's strokes (scripts/reference-strokes/edges, #334) of the owner's 2026-11-10 ones, recorded at the
// edge of the same 2,388 pt board without their events' raw data: each event's time, deltas and phases, put into a
// scroll event of the owner's pans, as the reference app's --edge and the replays take them.
//   swift scripts/edge-strokes.swift
import AppKit

let dir = "scripts/reference-strokes/"
let made = [("edge-hold", "push-hold", [1, 2, 4, 5, 6]), ("edge-release", "release", [1, 2, 3, 4, 5]), ("edge-flick", "flick", [1, 2, 3, 4, 5]),
            ("edge-pull-back", "pull-back", [1, 2, 3]), ("edge-corner", "diagonal", [1, 2, 3, 4])]
func json(_ path: String) -> [String: Any] { try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path))) as! [String: Any] }
let pan = json(dir + "pans/pan-flick-2.json")
let template = CGEvent(withDataAllocator: nil, data: Data(base64Encoded: (pan["raw"] as! [[String]])[0][1])! as CFData)!
// NSEvent's phases as CGEvent's
let phases = [0: 0, 1: 1, 4: 2, 8: 4, 16: 8, 32: 128], momenta = [0: 0, 1: 1, 4: 2, 8: 3]
func field(_ n: UInt32) -> CGEventField { CGEventField(rawValue: n)! }

for (name, from, takes) in made {
  for (i, take) in takes.enumerated() {
    let s = json(dir + "\(from)-\(take).json"), events = s["events"] as! [[Double]]
    let raw = events.map { e -> [String] in
      let c = template.copy()!
      for (axis, d) in [(0, e[2]), (1, e[1])] as [(UInt32, Double)] {
        c.setIntegerValueField(field(11 + axis), value: Int64(d / 10))
        c.setDoubleValueField(field(93 + axis), value: d / 10)
        c.setIntegerValueField(field(96 + axis), value: Int64(d))
        for n in [175, 177] as [UInt32] { c.setDoubleValueField(field(n + axis), value: 0) }
      }
      c.setIntegerValueField(field(99), value: Int64(phases[Int(e[3])]!))
      c.setIntegerValueField(field(123), value: Int64(momenta[Int(e[4])]!))
      return [String(e[0]), (c.data! as Data).base64EncodedString()]
    }
    // the diagonals slid down the left edge: from 20 pt above the board's bottom, into the corner
    let start = s["start"] as! [Double], y = name == "edge-corner" ? 2388 - 949 - 20 : start[1]
    let frames = (s["frames"] as! [[Double]]).map { [$0[0], 1, $0[1], $0[2]] }
    let out: [String: Any] = ["schema": 1, "origin": 0, "dropped": 0, "entries": [], "start": [1, start[0], y], "window": pan["window"]!, "raw": raw,
                              "frames": ["fields": ["t", "zoom", "camX", "camY"], "rows": frames],
                              "context": ["app": "reference", "name": name, "from": "\(from)-\(take)"]]
    try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]).write(to: URL(fileURLWithPath: dir + "edges/\(name)-\(i + 1).json"))
  }
}
