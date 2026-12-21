import Foundation

public struct MergeResult: Equatable, Sendable {
  public var record: Record
  /// A new card keeping text that would otherwise be lost.
  public var copy: Record?
}

/// Three-way merge of one record: `base` as last pulled, `local` as this device has it, `incoming`
/// from the server. Each field takes the side that changed it, the server's when both did; text
/// or notes both sides changed differently, or changed on one side and deleted on the other, go
/// into a copy card so that nothing typed is lost.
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
      let mine = l != b && (i == b || i == l) && !(conflict && texts.contains(key))
      out[key] = mine ? l : i
    }
    return MergeResult(record: Record(out), copy: conflict ? copy(of: local) : nil)
  }

  /// How far right of and below the original a copy stands.
  static let copyOffset = 24.0

  /// Whether text or notes differ.
  static func textChanged(_ a: Record, _ b: Record) -> Bool { texts.contains { a[$0]?.string ?? "" != b[$0]?.string ?? "" } }

  /// What was typed into `r`, as a card beside it; nil when that is nothing.
  static func copy(of r: Record) -> Record? {
    guard texts.contains(where: { r[$0]?.string ?? "" != "" }) else { return nil }
    var c = r
    if let p = Records.unpair(r["pos"]) { c["pos"] = Records.pair(p.0 + copyOffset, p.1 + copyOffset) }
    return c
  }
}
