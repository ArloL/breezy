import Foundation
import Testing
@testable import BreezyKit

/// As web/test/offline-move.test.ts's, whose cases these are.
private struct OfflineMove: Decodable, CustomTestStringConvertible {
  var name: String
  var offline: [String]
  var online: [String]
  /// Once both have it all, by whom.
  var then: [String]?
  /// Where every card rests on both.
  var want: [String: [Double]]
  var testDescription: String { name }
}

@MainActor private final class Mover {
  let store: Store, model: BoardModel, binding: BoardBinding

  init(_ store: Store, _ id: String) {
    self.store = store
    model = BoardModel(board: store.board(id))
    binding = BoardBinding(id: id, model: model, store: store)
    binding.restack = { $0.gravity(h48) }
  }

  func play(_ step: String) {
    let w = step.split(separator: " ").map(String.init)
    if w[0] == "undo" {
      model.undoManager.undo()
    } else {
      model.perform(w[0]) { b in
        if w[0] == "delete" {
          b.remove([w[1]])
        } else {
          let x = Double(w[2])!, y = Double(w[3])!
          if w[0] == "move" {
            let i = b.cardIndex(w[1])!
            (b.cards[i].x, b.cards[i].y) = (x, y)
          } else {
            let n = b.lanes.firstIndex { $0.id == w[1] }!, dx = x - b.lanes[n].x, dy = y - b.lanes[n].y
            for c in b.cardsInLane(w[1], heightOf: h48) {
              let i = b.cardIndex(c.id)!
              (b.cards[i].x, b.cards[i].y) = (c.x + dx, c.y + dy)
            }
            (b.lanes[n].x, b.lanes[n].y) = (x, y)
          }
        }
        b.gravity(h48)
      }
    }
    binding.flush()
  }
}

@MainActor @Test(arguments: try JSONDecoder().decode([OfflineMove].self, from: fixture("offline-move.json")), ["online", "offline"])
private func aCardTakenToAnotherColumnStaysThereThoughItsOldLaneClosedUpAroundItMeanwhile(c: OfflineMove, first: String) {
  let store = Store()
  let id = store.createBoard(title: "B", contents: board(
    [card("x", 24, 72), card("y", 24, 144), card("z", 24, 216), card("p", 336, 72)],
    ["a", "b", "c"].enumerated().map { lane($1, 312 * Double($0), 0, 288, 720) }))
  settle(store)
  let all = ["online": Mover(store, id), "offline": Mover(Store(state: store.state), id)], second = first == "online" ? "offline" : "online"
  var server: [String: Incoming] = [:], version = 1
  /// Pulls, then pushes, as a cycle does; → how much it pushed.
  func sync(_ who: String) -> Int {
    let d = all[who]!
    d.store.merge(Array(server.values))
    d.binding.pull()
    let sent = d.store.pending.map { p in
      version += 1
      return Incoming(id: p.id, version: version, record: p.record)
    }
    for p in sent {
      d.store.accepted(p.id, version: p.version, record: p.record)
      server[p.id] = p
    }
    return sent.count
  }
  func meet() {
    for who in [first, second, first] { _ = sync(who) }
    #expect(sync(second) + sync(first) == 0, "nothing goes back and forth")
  }
  for step in c.offline { all["offline"]!.play(step) }
  for step in c.online { all["online"]!.play(step) }
  meet()
  for step in c.then ?? [] {
    let w = step.split(separator: " ", maxSplits: 1).map(String.init)
    all[w[0]]!.play(w[1])
    meet()
  }
  for (who, d) in all {
    let places: [String: [Double]] = Dictionary(uniqueKeysWithValues: d.model.board.cards.map { ($0.id, [$0.x, $0.y]) })
    #expect(places == c.want, "\(who)")
  }
  let on = all["online"]!, off = all["offline"]!
  #expect(on.model.board.lanes == off.model.board.lanes)
  let records: (Mover) -> [String: Record] = { $0.store.state.records.mapValues { $0.current } }
  #expect(records(on) == records(off))
}
