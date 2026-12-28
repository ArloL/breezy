import BreezyKit
import Foundation

/// A device's state for the hub's checks, canonical so that a web device's equals a Swift one's: cards and lanes in the
/// store's order, `notes` and `title` "" when absent, numbers as the store has them. Over all the device's spaces:
/// `pending` and `mine` add up, `connected` needs every live layer connected, `status` is the first space's.
enum Snapshot {
  /// `makers` has who each board and card is by, `writers` who last wrote each card's front and back.
  /// `shown` is the open board's model, unless it is in a gesture: whether its content is its store's, leaving out what
  /// stacking moves here; where it stacked them (`places`), which every device showing these cards and lanes does alike,
  /// and where it would once more (`again`): nowhere else, but where two lanes `overlap`.
  @MainActor static func of(
    _ spaces: Spaces, shown: (id: String, model: BoardModel, store: Store, restack: ((inout Board) -> Void)?)? = nil
  ) -> JSONValue {
    var boards: Fields = [:], overlays: Fields = [:], makers: Fields = [:], writers: Fields = [:], seen: Set<String> = []
    var pending = 0, mine = 0
    for g in spaces.spaces {
      for (id, title) in g.store.boards {
        let b = g.store.board(id)
        for r in [id] + b.cards.map(\.id) { makers[r] = g.store.state.records[r]?.current["by"] ?? .null }
        for c in b.cards { for k in ["textBy", "notesBy"] { writers["\(c.id) \(k)"] = g.store.state.records[c.id]?.current[k] ?? .null } }
        boards[id] = .object([
          "title": .string(title),
          "cards": .array(b.cards.map { c in
            .object([
              "id": .string(c.id), "x": .number(c.x), "y": .number(c.y), "w": .number(c.w), "text": .string(c.text),
              "notes": .string(c.notes ?? ""), "color": .int(c.color),
            ])
          }),
          "lanes": .array(b.lanes.map { l in
            .object([
              "id": .string(l.id), "x": .number(l.x), "y": .number(l.y), "w": .number(l.w), "h": .number(l.h), "title": .string(l.title),
            ])
          }),
        ])
        overlays[id] = .int(g.live?.overlay(on: id).count ?? 0)
      }
      pending += g.store.pending.count
      mine += g.live?.mine.count ?? 0
      seen.formUnion(g.live?.peers.values.compactMap(\.person?.device) ?? [])
    }
    let connected = !spaces.spaces.isEmpty && spaces.spaces.allSatisfy { $0.live?.connected == true }
    return .object([
      "boards": .object(boards), "makers": .object(makers), "writers": .object(writers), "pending": .int(pending), "overlays": .object(overlays), "mine": .int(mine),
      "connected": .bool(connected), "seen": .array(seen.sorted().map(JSONValue.string)),
      "status": .string(status(spaces.spaces.first?.engine.status.state ?? .local)),
      "shown": shown.flatMap { s in
        guard !s.model.inGesture else { return nil }
        let now = s.model.board, lanes = now.lanes
        var again = now
        s.restack?(&again)
        let overlap = lanes.indices.contains { i in lanes[..<i].contains { $0.rect.intersects(lanes[i].rect) } }
        return .object([
          "board": .string(s.id), "same": .bool(content(s.store.board(s.id)) == content(now)), "places": places(now),
          "again": places(again), "overlap": .bool(overlap),
        ])
      } ?? .null,
    ])
  }

  /// What a board shows but for where stacking puts cards and how tall lanes grow, which stay local, and lanes' order,
  /// which a pull sets.
  static func content(_ b: Board) -> [String] {
    b.cards.map { "\($0.id) \($0.x) \($0.w) \($0.color) \($0.text) \($0.notes ?? "")" }
      + b.lanes.sorted { $0.id < $1.id }.map { "\($0.id) \($0.x) \($0.y) \($0.w) \($0.title)" }
  }

  static func places(_ b: Board) -> JSONValue {
    .array(b.cards.map { .array([.string($0.id), .number($0.y)]) } + b.lanes.map { .array([.string($0.id), .number($0.h)]) })
  }

  static func status(_ s: SyncStatus.State) -> String {
    switch s {
    case .local: "local"
    case .synced: "synced"
    case .offline: "offline"
    case .unreachable: "unreachable"
    case .notInSpace: "notInSpace"
    }
  }
}
