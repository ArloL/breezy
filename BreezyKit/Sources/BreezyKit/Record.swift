import Foundation

/// A board, lane or card as it syncs: the JSON object its blob decrypts to. A card's or board's `by` is Your Name on the
/// device that made it; none on one from before it was kept. A card's `textBy` and `notesBy` are Your Name on the device
/// that last changed its front and its back; none where nobody did since these are kept, or without a name. An older app
/// keeps them, but doesn't set them. They decide nothing about the text. A deleted one keeps all three, for the undo.
public struct Record: Codable, Equatable, Sendable {
  public static let format = 1
  public var fields: [String: JSONValue]

  public init(_ fields: [String: JSONValue]) { self.fields = fields }
  public init(from decoder: Decoder) throws { fields = try [String: JSONValue](from: decoder) }
  public func encode(to encoder: Encoder) throws { try fields.encode(to: encoder) }

  public subscript(key: String) -> JSONValue? {
    get { fields[key] }
    set { fields[key] = newValue }
  }

  public var kind: String? { self["kind"]?.string }
  public var deleted: Bool { self["deleted"] == .bool(true) }
  public var format: Int { self["format"]?.number.map { Int(min(max($0, -1e9), 1e9)) } ?? 0 }
  public var board: String? { self["board"]?.string }

  /// Itself, what becomes of `was`, by whoever that and its sides were by.
  func by(as was: Record) -> Record {
    var r = self
    for key in ["by", "textBy", "notesBy"] { if let by = was[key] { r[key] = by } }
    return r
  }

  /// Itself with each side by who wrote it: as `base`, what the server has, says where that has the same text, so that
  /// there is nothing to push; else as `was`, what it was here, where the text stays; else `mine`, nil for no name.
  func named(base: Record?, was: Record?, mine: String?) -> Record {
    let live = base.flatMap { $0.deleted ? nil : $0 }
    var r = self
    for k in Merge.texts {
      let name: JSONValue?
      if let live, Merge.sameText(self[k], live[k]) {
        name = live[k + "By"]
      } else if let was, was.deleted ? live == nil : Merge.sameText(self[k], was[k]) {
        name = was[k + "By"]
      } else {
        name = mine.map(JSONValue.string)
      }
      r[k + "By"] = name
    }
    return r
  }

  /// What stays of a deleted record, for good.
  public static func marker(_ kind: String) -> Record {
    Record(["format": .number(Double(format)), "kind": .string(kind), "deleted": .bool(true)])
  }
}

/// A local edit to one record: fields to set (all of them for a new record), or its deletion.
public enum Change: Equatable, Sendable {
  case fields([String: JSONValue])
  case deleted(String)
}

/// Boards as records and back. A card's `pos` and a lane's `pos` and `size` are pairs, so that a merge
/// never takes x from one move and y from another.
public enum Records {
  static func pair(_ a: Double, _ b: Double) -> JSONValue { .array([.number(a), .number(b)]) }

  static func unpair(_ v: JSONValue?) -> (Double, Double)? {
    guard let a = v?.array, a.count == 2, let x = a[0].number, let y = a[1].number, x.isFinite, y.isFinite else { return nil }
    return (x, y)
  }

  public static func card(_ c: Card, board: String, order: String) -> Record {
    Record([
      "format": .number(Double(Record.format)), "kind": .string("card"), "board": .string(board),
      "text": .string(c.text), "notes": .string(c.notes ?? ""), "color": .number(Double(c.color)),
      "pos": pair(c.x, c.y), "w": .number(c.w), "order": .string(order),
    ])
  }

  public static func lane(_ l: Lane, board: String) -> Record {
    Record([
      "format": .number(Double(Record.format)), "kind": .string("lane"), "board": .string(board),
      "title": .string(l.title), "pos": pair(l.x, l.y), "size": pair(l.w, l.h),
    ])
  }

  public static func board(title: String) -> Record {
    Record(["format": .number(Double(Record.format)), "kind": .string("board"), "title": .string(title)])
  }

  /// A space's name, kept in the record whose id is the space's.
  public static func space(name: String) -> Record {
    Record(["format": .number(Double(Record.format)), "kind": .string("space"), "name": .string(name)])
  }

  /// Board `id` as `records` describe it: cards by order key, then id; lanes by id.
  public static func board(_ id: String, from records: [String: Record]) -> Board {
    var cards: [(order: String, card: Card)] = []
    var lanes: [Lane] = []
    for (rid, r) in records where !r.deleted && r.board == id {
      let (x, y) = unpair(r["pos"]) ?? (0, 0)
      switch r.kind {
      case "card":
        let notes = r["notes"]?.string ?? ""
        let color = Int(min(max(r["color"]?.number ?? 1, 1), 5))
        let w = r["w"]?.number.flatMap { $0.isFinite ? $0 : nil } ?? Metrics.cardWidth
        let c = Card(id: rid, x: x, y: y, w: w, text: r["text"]?.string ?? "", notes: notes.isEmpty ? nil : notes, color: color)
        cards.append((r["order"]?.string ?? "", c))
      case "lane":
        let (w, h) = unpair(r["size"]) ?? (Metrics.laneWidth, Metrics.laneHeight)
        lanes.append(Lane(id: rid, x: x, y: y, w: w, h: h, title: r["title"]?.string ?? ""))
      default:
        break
      }
    }
    cards.sort { ($0.order, $0.card.id) < ($1.order, $1.card.id) }
    return Board(cards: cards.map(\.card), lanes: lanes.sorted { $0.id < $1.id })
  }

  /// What changed from `old` to `new`, both board `id`: whole records for new items, the changed
  /// fields of the others, and deletions. `orders` holds the order keys the store has for its cards.
  public static func changes(from old: Board, to new: Board, board id: String, orders: [String: String]) -> [String: Change] {
    var out: [String: Change] = [:]
    let keys = planted("order-all") ? OrderKey.assign(new.cards.map(\.id), keeping: orders) : orderKeys(from: old, to: new, orders: orders)
    let oldCards = Dictionary(old.cards.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    for c in new.cards {
      let now = card(c, board: id, order: keys[c.id]!)
      guard let was = oldCards[c.id] else {
        out[c.id] = .fields(now.fields)
        continue
      }
      let diff = changed(card(was, board: id, order: orders[c.id] ?? ""), now)
      if !diff.isEmpty { out[c.id] = .fields(diff) }
    }
    let oldLanes = Dictionary(old.lanes.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    for l in new.lanes {
      let now = lane(l, board: id)
      guard let was = oldLanes[l.id] else {
        out[l.id] = .fields(now.fields)
        continue
      }
      let diff = changed(lane(was, board: id), now)
      if !diff.isEmpty { out[l.id] = .fields(diff) }
    }
    let cardIDs = Set(new.cards.map(\.id)), laneIDs = Set(new.lanes.map(\.id))
    for c in old.cards where !cardIDs.contains(c.id) { out[c.id] = .deleted("card") }
    for l in old.lanes where !laneIDs.contains(l.id) { out[l.id] = .deleted("lane") }
    return out
  }

  /// Keys for `new`'s cards, writing only an order changed here: cards that kept their places relative to each other
  /// since `old` stay in the order of `orders`, which may hold another device's reorder, and the rest get keys after the
  /// card before them in `new`.
  static func orderKeys(from old: Board, to new: Board, orders: [String: String]) -> [String: String] {
    let was = Dictionary(old.cards.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { a, _ in a })
    let ids = new.cards.map(\.id)
    let kept = OrderKey.longestIncreasing(ids.map { was[$0] })
    var after: [String: [String]] = [:]
    var prev = ""
    for (i, id) in ids.enumerated() {
      if kept.contains(i) { prev = id } else { after[prev, default: []].append(id) }
    }
    let stay = ids.indices.filter(kept.contains).map { ids[$0] }.sorted { (orders[$0] ?? "", $0) < (orders[$1] ?? "", $1) }
    let sequence = (after[""] ?? []) + stay.flatMap { [$0] + (after[$0] ?? []) }
    let staying = Set(stay)
    return OrderKey.assign(sequence, keeping: orders.filter { staying.contains($0.key) })
  }

  static func changed(_ a: Record, _ b: Record) -> [String: JSONValue] { b.fields.filter { a[$0.key] != $0.value } }
}
