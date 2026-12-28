import Foundation

public struct MergeResult: Equatable, Sendable {
  public var record: Record
  /// A new card keeping text that would otherwise be lost.
  public var copy: Record?
}

/// Three-way merge of one record: `base` as last pulled, `local` as this device has it, `incoming`
/// from the server. Each field takes the side that changed it, the server's when both did,
/// but a place in another column over one up or down; text or notes both sides changed differently,
/// or changed on one side and deleted on the other, go into a copy card so that nothing typed is lost.
public enum Merge {
  static let texts = ["text", "notes"]

  public static func record(base: Record?, local: Record, incoming: Record) -> MergeResult {
    if planted("merge-local") { return MergeResult(record: local, copy: nil) }
    let base = base ?? Record([:])
    if incoming.deleted || local.deleted {
      let survivor = incoming.deleted ? (local.deleted ? nil : local) : incoming
      let marker = incoming.deleted ? incoming : local
      return MergeResult(record: marker, copy: survivor.flatMap { textChanged($0, base) ? copy(of: $0) : nil })
    }
    var out: [String: JSONValue] = [:]
    // then the copy has all that was typed here, and the card none of it
    let conflict = texts.contains { local[$0] != base[$0] && incoming[$0] != base[$0] && incoming[$0] != local[$0] }
    for key in Set(base.fields.keys).union(local.fields.keys).union(incoming.fields.keys) {
      let b = base[key], l = local[key], i = incoming[key]
      let mine = l != b && (i == b || i == l || key == "pos" && across(b, l) && !across(b, i)) && !(conflict && texts.contains(key))
      out[key] = mine ? l : i
    }
    // who wrote a text goes with it; one written alike on both sides is by whom the server says
    if !planted("merge-names") {
      for k in texts { out[k + "By"] = (sameText(out[k], incoming[k]) ? incoming : local)[k + "By"] }
    }
    return MergeResult(record: Record(out), copy: conflict ? copy(of: local) : nil)
  }

  /// Whether place `p` is in another column than `base`: put there by hand, where one up or down may be its lane's
  /// closing up or making room. A lane's as its cards', so that they stay together.
  private static func across(_ base: JSONValue?, _ p: JSONValue?) -> Bool {
    guard let a = base?.array, let b = p?.array else { return false }
    return a.first != b.first
  }

  /// Text or notes but for the space at their end, as the web compares them.
  static func ended(_ v: JSONValue?) -> String {
    let s = v?.string ?? ""
    return String(s[..<(s.lastIndex { !$0.isWhitespace }.map(s.index(after:)) ?? s.startIndex)])
  }
  static func sameText(_ a: JSONValue?, _ b: JSONValue?) -> Bool { ended(a) == ended(b) }

  /// Whether text or notes differ.
  static func textChanged(_ a: Record, _ b: Record) -> Bool { texts.contains { a[$0]?.string ?? "" != b[$0]?.string ?? "" } }

  /// What was typed into `r`, as a card of its own, which the store finds a place for; nil when that is nothing.
  static func copy(of r: Record) -> Record? {
    texts.contains { r[$0]?.string ?? "" != "" } ? r : nil
  }
}
