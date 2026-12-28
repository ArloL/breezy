import Foundation
import Testing
@testable import BreezyKit

/// As web/test/unseen.test.ts's, whose cases these are.
struct Unseen: Decodable, Sendable, CustomTestStringConvertible {
  struct Step: Decodable, Sendable {
    var join, begin, caughtUp, resynced, reload, push, taken: Bool?
    var pull, make, edit: [String: Record]?
    var delete: [String: String]?
    var epoch: String?
    var seen, unseen, new, typing, pending: [String]?
    var cards: [String: [String]]?
    var looked: [Look]?
    var changed: [String: [String: String]]?
    var sides: [String: [String]]?
    var writers: [String: [String?]]?
  }

  var name: String
  var me: String
  var state: SpaceState?
  var steps: [Step]
  var testDescription: String { name }

  static let all = try! JSONDecoder().decode([Unseen].self, from: fixture("unseen.json"))
}

@Test(arguments: Unseen.all) func whatTheOtherAddedIsNewUntilItIsSeen(_ c: Unseen) throws {
  func open(_ state: SpaceState) -> Store {
    let s = Store(state: state)
    s.maker = { c.me }
    return s
  }
  var s = open(c.state ?? SpaceState()), version = 10, sent: [(id: String, base: Int, record: Record)] = []
  for (i, step) in c.steps.enumerated() {
    let at: Comment = "step \(i + 1)"
    if step.join == true { s.join(Invite(server: testServer, space: newID(), secret: newID())) }
    if step.begin == true { s.startSyncing(server: testServer) }
    if step.join == true || step.begin == true { _ = s.note(epoch: "e1") }
    if let typing = step.typing { s.keeps = typing.contains }
    if let pull = step.pull {
      version += 1
      s.merge(pull.map { Incoming(id: $0, version: version, record: $1) })
    }
    if step.caughtUp == true { s.caughtUp() }
    if let make = step.edit ?? step.make { s.apply(make.mapValues { .fields($0.fields) }) }
    if let delete = step.delete { s.apply(delete.mapValues { .deleted($0) }) }
    if step.push == true {
      sent = s.pending
      s.sending(Dictionary(uniqueKeysWithValues: sent.map { ($0.id, $0.record) }))
    }
    if step.taken == true {
      version += 1
      for p in sent { s.accepted(p.id, version: version, record: p.record) }
    }
    if let seen = step.seen { s.seen(seen) }
    if let looked = step.looked { s.looked(looked) }
    if let epoch = step.epoch { #expect(s.note(epoch: epoch), at) }
    if step.resynced == true { s.resynced() }
    if step.reload == true { s = open(try JSONDecoder().decode(SpaceState.self, from: JSONEncoder().encode(s.state))) }
    if let unseen = step.unseen { #expect(s.state.unseen.sorted() == unseen, at) }
    if let new = step.new { #expect(s.state.records.keys.filter(s.isNew).sorted() == new, at) }
    for (b, ids) in step.cards ?? [:] { #expect(s.newCards(on: b).sorted() == ids, at) }
    if let changed = step.changed { #expect(s.state.changed == changed, at) }
    for (id, sides) in step.sides ?? [:] { #expect(s.changedSides(of: id) == sides, at) }
    for (id, by) in step.writers ?? [:] {
      let r = s.state.records[id]?.current
      #expect([r?["textBy"]?.string, r?["notesBy"]?.string] == by, at)
    }
    if let pending = step.pending { #expect(s.pending.map(\.id) == pending, at) }
  }
}

@MainActor @Test func aSpaceJoinedWhoseBoardsTakeTwoPagesHasNothingNewThenWhatTheOtherAddsAndPushesNothingOfIt() async {
  let server = FakeServer(), ben = Device(server), c = newID()
  ben.store.maker = { "Ben" }
  let invite = ben.store.startSyncing(server: testServer), many = SyncEngine.pageSize + 20
  let id = ben.store.createBoard(title: "Trip", contents: board((0..<many).map { _ in card(newID(), 0, 0) }))
  await ben.engine.sync()
  let ada = Device(server, joining: invite)
  ada.store.maker = { "Ada" }
  await ada.engine.sync()
  #expect(ada.transport.log == ["pull", "pull"])
  #expect(ada.store.board(id).cards.count == many && ada.store.state.unseen.isEmpty)
  ben.edit(id) { $0.cards.append(card(c, 0, 0)) }
  await ben.engine.sync()
  await ada.engine.sync()
  #expect(ada.store.newCards(on: id) == [c])
  let next = ben.store.createBoard(title: "Next")
  await ben.engine.sync()
  await ada.engine.sync()
  #expect(ada.store.news(on: id) == "1 new" && ada.store.news(on: next) == "New")
  ada.store.seen([next])
  #expect(ada.store.news(on: next) == nil)
  var saves = 0
  ada.store.onDirty = { saves += 1 }
  ada.store.seen([c])
  ada.store.seen([c])
  #expect(ada.store.newCards(on: id).isEmpty && saves == 1 && ada.store.pending.isEmpty)
}

@MainActor @Test func aSideTheOtherChangedIsSavedOnceAsItIsLookedAtAndNothingOfItIsPushed() async {
  let server = FakeServer(), ben = Device(server), c = newID()
  ben.store.maker = { "Ben" }
  let invite = ben.store.startSyncing(server: testServer), id = ben.store.createBoard(title: "Trip", contents: board([card(c, 0, 0)]))
  await ben.engine.sync()
  let ada = Device(server, joining: invite)
  ada.store.maker = { "Ada" }
  await ada.engine.sync()
  ben.edit(id) { $0.cards[0].notes = "theirs" }
  await ben.engine.sync()
  await ada.engine.sync()
  #expect(ada.store.changedSides(of: c) == ["notes"] && ben.store.state.changed.isEmpty)
  ben.edit(id) { $0.cards[0].text = "theirs too " }
  await ben.engine.sync()
  await ada.engine.sync()
  // by card, not by side, and not while the other may be writing on
  #expect(Set(ada.store.changes(on: id)) == [Look(id: c, side: "text", text: "theirs too"), Look(id: c, side: "notes", text: "theirs")])
  #expect(ada.store.news(on: id) == "1 new" && ada.store.news(on: id, held: [c]) == nil)
  ada.store.looked([Look(id: c, side: "text", text: "theirs too")])
  #expect(ada.store.changedSides(of: c) == ["notes"] && ada.store.news(on: id) == "1 new")
  var saves = 0
  ada.store.onDirty = { saves += 1 }
  let look = Look(id: c, side: "notes", text: "theirs")
  ada.store.looked([look])
  ada.store.looked([look])
  #expect(ada.store.changedSides(of: c).isEmpty && saves == 1 && ada.store.pending.isEmpty)
}
