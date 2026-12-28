import Foundation
import Testing
@testable import BreezyKit

/// As web/test/level-tops.test.ts's, whose cases these are.
private struct LevelTops: Decodable, CustomTestStringConvertible {
  var name: String
  /// Of a card on the Mac and on the phone, where not 48.
  var heights: [String: [Double]]
  var loose: String?
  /// Each puts a card at the lane's end, a new one or the `loose` one, and goes to the other; with "&", two at once.
  var steps: [String]
  var want: String
  var testDescription: String { name }
}

@MainActor @Test(arguments: try JSONDecoder().decode([LevelTops].self, from: fixture("level-tops.json")))
private func cardsWithLevelTopsShowInOneOrderOnDevicesThatWrapDifferently(c: LevelTops) {
  let first = Store()
  let id = first.createBoard(title: "B", contents: board(c.loose.map { [card($0, 600, 72)] } ?? [], [lane("l", 0, 0, 288, 240)]))
  settle(first)
  let stores = [first, Store(state: first.state)]
  let bindings = stores.enumerated().map { n, store in
    let b = BoardBinding(id: id, model: BoardModel(board: store.board(id)), store: store)
    b.restack = { $0.gravity { c.heights[$0]?[n] ?? 48 } }
    return b
  }
  var version = 1
  for step in c.steps {
    for one in step.components(separatedBy: " & ") {
      let w = one.split(separator: " ").map(String.init), binding = bindings[w[0] == "mac" ? 0 : 1]
      binding.model.perform("put") { b in
        let at = card(w[1], 24, b.lanes[0].y + b.lanes[0].h - 24)
        if let i = b.cardIndex(w[1]) { (b.cards[i].x, b.cards[i].y) = (at.x, at.y) } else { b.cards.append(at) }
        binding.restack?(&b)
      }
      binding.flush()
    }
    let sent = stores.map { s in
      s.pending.map { p in
        version += 1
        return Incoming(id: p.id, version: version, record: p.record)
      }
    }
    for (n, s) in stores.enumerated() {
      for p in sent[n] { s.accepted(p.id, version: p.version, record: p.record) }
      s.merge(sent[1 - n])
      bindings[n].pull()
    }
  }
  for (n, b) in bindings.enumerated() {
    #expect(b.model.board.cards.sorted { $0.y < $1.y }.map(\.id).joined(separator: " ") == c.want, "\(["mac", "phone"][n])")
  }
}
