// Mirrored in web/test/collab.test.js: the same cases, so that both apps' glue behaves alike.
import Foundation
import Testing
@testable import BreezyKit

private func id(_ n: UInt8) -> String { Base64URL.encode(Data(repeating: n, count: 16)) }
private let C1 = id(0xc1), C2 = id(0xc2), C3 = id(0xc3)

/// A device in a space with boards `b1` (cards C1, C2) and `b2` (C3), its Collab, and another device watching `b1`.
@MainActor private final class Setup {
  let clock = Clock()
  let relay: FakeRelay
  let store = Store()
  let transport: FakeTransport
  let engine: SyncEngine
  let live: Live
  let other: Live
  let group: Spaces.Group
  let collab: Collab
  let b1: String
  let b2: String
  /// What `open` made, kept as the apps' documents keep them.
  var bindings: [BoardBinding] = []

  init(_ contents: Board = board([card(C1, 0, 0), card(C2, 480, 0)])) async {
    relay = FakeRelay(clock: clock)
    _ = store.startSyncing(server: testServer)
    b1 = store.createBoard(title: "One", contents: contents)
    b2 = store.createBoard(title: "Two", contents: board([card(C3, 0, 0)]))
    let t = FakeTransport(FakeServer())
    transport = t
    let clock = clock
    engine = SyncEngine(store: store, now: { clock.now }, transport: { _, _ in t })
    await engine.sync()
    let keys = try! SpaceKeys(state: store.state), space = store.state.space!, relay = relay
    let live = { (name: String) in
      Live(relay: "wss://relay.example/", space: space, keys: keys, me: Person(device: newID(), name: name),
           socket: { relay.connect($0) }, now: { clock.now }, uptime: { clock.now.timeIntervalSince1970 * 1000 },
           schedule: { clock.schedule($0, $1) })
    }
    let mine = live("Ana")
    self.live = mine
    other = live("Bo")
    engine.onPushing = { mine.pushing() }
    engine.onPushed = { mine.sendPushed($0) }
    engine.onPulled = { [store] in mine.noteCursor($0, epoch: store.state.epoch) }
    mine.onWelcome = { [engine] in engine.retryNow(changed: false) }
    for l in [mine, other] {
      l.connect()
      relay.run()
    }
    mine.setPresence(board: b1, selection: [])
    other.setPresence(board: b1, selection: [])
    relay.run()
    group = Spaces.Group(store: store, engine: engine, file: StoreFile(url: FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).json")))
    group.live = mine
    collab = Collab(group: group, holds: GestureHolds())
  }

  /// Board `b` open, as the apps open it.
  func open(_ b: String) -> (model: BoardModel, session: Collab.Session) {
    let model = BoardModel(board: store.board(b))
    let binding = BoardBinding(id: b, model: model, store: store)
    bindings.append(binding)
    return (model, collab.open(b, model: model, binding: binding))
  }

  var pushes: Int { transport.log.filter { $0 == "push" }.count }

  /// Lets syncs, finishes, gesture ends and the relay run.
  func settle() async {
    for _ in 0..<200 { await Task.yield() }
    relay.run()
  }

  func color(_ b: String, _ c: String) -> Int? { store.board(b).cards.first { $0.id == c }?.color }
  func x(_ b: String, _ c: String) -> Double? { store.board(b).cards.first { $0.id == c }?.x }
}

/// Card C1 of `d` open for typing, as the apps open it; `ended` once the edit ended by itself.
@MainActor private final class Edit {
  let model: BoardModel
  var ended = false

  init(_ d: Setup) async {
    let (model, session) = d.open(d.b1), binding = d.bindings.last!
    self.model = model
    binding.editing = { [unowned self] in ended || !model.inGesture ? nil : C1 }
    binding.blocked = { [unowned self] b, _ in
      ended = true
      model.cancel(to: b)
    }
    binding.taken = { d.live.taken }
    d.engine.flushLocal = { binding.flush() }
    d.store.onChange = { _, remote in if remote { binding.pull() } }
    d.live.onChange = { binding.held() }
    model.begin()
    session.hold([C1])
    await d.settle()
  }

  func type(_ text: String) { model.update { $0.setText(C1, text) } }
}

/// Another device of the space that has what the server has, and pushes what `change` does to its store.
@MainActor @discardableResult private func elsewhere(_ d: Setup, _ change: (Store) -> Void = { _ in }) async -> [String] {
  var state = SpaceState()
  (state.server, state.space, state.secret) = (d.store.state.server, d.store.state.space, d.store.state.secret)
  let store = Store(state: state)
  let clock = d.clock, t = FakeTransport(d.transport.server)
  let engine = SyncEngine(store: store, now: { clock.now }, transport: { _, _ in t })
  await engine.sync()
  change(store)
  await engine.sync()
  return store.board(d.b1).cards.filter { $0.id != C2 }.map { "\($0.id == C1 ? "C1" : "copy") \($0.text)" }.sorted()
}

private func move(_ c: String, _ x: Double) -> (inout Board) -> Void {
  { b in if let i = b.cards.firstIndex(where: { $0.id == c }) { b.cards[i].x = x } }
}

@MainActor @Test func aRecolourOutsideAGestureFlushesPushesAtOnceAndSendsOneKeyframeWhenThePushGoesNowAndNoneBehindABackOff() async {
  let d = await Setup()
  let (model, _) = d.open(d.b1)
  let before = d.pushes
  model.perform("Color") { $0.setColor([C1], 3) }
  #expect(d.color(d.b1, C1) == 3)
  await d.settle()
  #expect(d.pushes == before + 1)
  #expect(d.other.overlay(on: d.b1) == [C1: ["color": .number(3)]])
  d.transport.online = false
  await d.engine.sync()
  d.transport.online = true
  model.perform("Color") { $0.setColor([C2], 4) }
  #expect(d.color(d.b1, C2) == 4)
  await d.settle()
  #expect(d.pushes == before + 1)
  #expect(d.other.overlay(on: d.b1)[C2] == nil)
}

@MainActor @Test func aPressHoldsMovesSendLiveBodiesNothingIsPushedUntilTheEndTheEndFlushesPushesThenReleases() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  var held: [Int] = []
  d.transport.beforePush = { held.append(d.live.mine.count) }
  let before = d.pushes
  model.begin()
  session.hold([C1])
  d.relay.run()
  #expect(d.other.taken == [C1])
  for x in [24.0, 48, 72] {
    d.clock.advance(0.03)
    model.update(move(C1, x))
    d.relay.run()
  }
  d.clock.advance(0.2)
  #expect(d.other.overlay(on: d.b1)[C1] == ["pos": .array([.number(72), .number(0)])])
  #expect(d.pushes == before)
  model.end("Move")
  await d.settle()
  #expect(d.x(d.b1, C1) == 72)
  #expect(d.pushes == before + 1)
  #expect(held == [1])
  #expect(d.live.mine.isEmpty)
  #expect(d.other.taken.isEmpty)
}

@MainActor @Test func aGesturesEndLetsGoOfItsCardAloneWhileTheNextGestureIsOpen() async {
  let d = await Setup()
  let one = d.open(d.b1), two = d.open(d.b2)
  one.model.begin()
  one.session.hold([C1])
  one.model.update(move(C1, 24))
  one.model.end("Move")
  two.model.begin()
  two.session.hold([C3])
  await d.settle()
  #expect(d.live.mine == [C3])
  #expect(d.other.taken == [C3])
  two.model.end("Move")
  await d.settle()
  #expect(d.live.mine.isEmpty)
  #expect(d.other.taken.isEmpty)
}

@MainActor @Test func aCardDroppedAndAtOnceTakenUpAgainStaysHeldThroughout() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  var taken: Set<Set<String>> = []
  d.other.onChange = { taken.insert(d.other.taken) }
  for x in [24.0, 48] {
    model.begin()
    session.hold([C1])
    model.update(move(C1, x))
    await d.settle()
    if x == 24 { model.end("Move") }
  }
  await d.settle()
  #expect(taken == [[C1]])
  model.end("Move")
  await d.settle()
  #expect(d.other.taken.isEmpty)
}

@MainActor @Test func anEditEndedInTheTurnTheNextGestureBeginsIsPushedAndItsCardLetGoWhileThatOneIsOpen() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  model.beginTyping()
  session.hold([C1])
  model.update { $0.setText(C1, "typed") }
  await d.settle()
  // the Mac's mouseDown, and New Lane chosen during an edit: the edit's end and the next gesture's begin in one turn
  model.end("Edit Card")
  model.begin()
  session.hold([C2])
  model.update(move(C2, 504))
  await d.settle()
  await d.settle()
  #expect(d.other.taken == [C2])
  var state = SpaceState()
  (state.server, state.space, state.secret) = (d.store.state.server, d.store.state.space, d.store.state.secret)
  let there = Store(state: state), clock = d.clock, t = FakeTransport(d.transport.server)
  await SyncEngine(store: there, now: { clock.now }, transport: { _, _ in t }).sync()
  #expect(there.board(d.b1).card(C1)?.text == "typed")
  #expect(there.board(d.b1).card(C2)?.x == 480)
  model.end("Move")
  await d.settle()
  #expect(d.other.taken.isEmpty)
  // each gesture is its own undo step
  model.undoManager.undo()
  #expect(model.board.card(C1)?.text == "typed" && model.board.card(C2)?.x == 480)
  model.undoManager.undo()
  #expect(model.board.card(C1)?.text != "typed" && !model.undoManager.canUndo)
}

@MainActor @Test func aGestureBegunInTheTurnTheOneBeforeEndedStaysOneThoughItsHoldWidensAndThatEndIsToldWithinIt() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  model.begin()
  session.hold([C1])
  model.update(move(C1, 24))
  model.end("Move")
  model.begin()
  session.hold([C2])
  model.update(move(C2, 504))
  // the end of the gesture before is told here
  await d.settle()
  session.hold([C1])
  model.update(move(C1, 48))
  await d.settle()
  #expect(d.other.taken == [C1, C2])
  let pushes = d.pushes
  model.update(move(C2, 528))
  await d.settle()
  #expect(d.pushes == pushes)
  #expect(d.other.taken == [C1, C2])
  model.end("Move")
  await d.settle()
  #expect(d.other.taken.isEmpty)
  #expect([d.x(d.b1, C1), d.x(d.b1, C2)] == [48, 528])
  model.undoManager.undo()
  model.undoManager.undo()
  #expect(!model.undoManager.canUndo)
}

@MainActor @Test func aNewCardMadeStraightOutOfAnEditIsHeldAloneAndTheEditPushed() async {
  let N = id(0xb7), d = await Setup()
  let (model, session) = d.open(d.b1)
  model.beginTyping()
  session.hold([C1])
  model.update { $0.setText(C1, "typed") }
  await d.settle()
  model.end("Edit Card")
  model.begin()
  model.update { $0.cards.append(card(N, 960, 0)) }
  model.beginTyping()
  session.hold([N])
  await d.settle()
  await d.settle()
  #expect(d.other.taken == [N])
  #expect(!d.store.pending.contains { $0.id == C1 })
}

@MainActor @Test func aDropThatWaitedForASyncUnderWayIsPushedWhileTheNextGestureIsOpenWithoutWhatThatOneHoldsAndThenLetGo() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1), binding = d.bindings.last!, two = d.open(d.b2)
  var go: CheckedContinuation<Void, Never>?, first = true
  d.transport.beforePush = {
    guard first else { return }
    first = false
    await withCheckedContinuation { go = $0 }
  }
  two.model.perform("Color") { $0.setColor([C3], 3) }
  await d.settle()
  model.begin()
  session.hold([C1])
  model.update(move(C1, 24))
  model.end("Move")
  // the binding tells a gesture's end a turn later
  await d.settle()
  model.begin()
  session.hold([C2])
  model.update(move(C2, 504))
  binding.flush()
  await d.settle()
  go?.resume()
  await d.settle()
  await d.settle()
  var state = SpaceState()
  (state.server, state.space, state.secret) = (d.store.state.server, d.store.state.space, d.store.state.secret)
  let there = Store(state: state), clock = d.clock, t = FakeTransport(d.transport.server)
  await SyncEngine(store: there, now: { clock.now }, transport: { _, _ in t }).sync()
  let x = { (c: String) in there.board(d.b1).cards.first { $0.id == c }?.x }
  #expect([x(C1), x(C2)] == [24, 480])
  #expect(d.other.taken == [C2])
  #expect(d.engine.holdBack?() == true)
  model.end("Move")
  await d.settle()
  #expect(d.x(d.b1, C2) == 504)
  #expect(d.other.taken.isEmpty)
}

/// `d`'s board `b1` open, and a sync under way that waits at its push until `go`.
@MainActor private final class MidSync {
  let model: BoardModel
  let session: Collab.Session
  let binding: BoardBinding
  private let d: Setup
  private var waiting: CheckedContinuation<Void, Never>?

  init(_ d: Setup) async {
    self.d = d
    (model, session) = d.open(d.b1)
    binding = d.bindings.last!
    let two = d.open(d.b2)
    var first = true
    d.transport.beforePush = { [unowned self] in
      guard first else { return }
      first = false
      await withCheckedContinuation { self.waiting = $0 }
    }
    two.model.perform("Color") { $0.setColor([C3], 3) }
    await d.settle()
  }

  func go() async {
    waiting?.resume()
    await d.settle()
    await d.settle()
  }

  /// What the server has of the board.
  func there() async -> Board {
    var state = SpaceState()
    (state.server, state.space, state.secret) = (d.store.state.server, d.store.state.space, d.store.state.secret)
    let there = Store(state: state), clock = d.clock, t = FakeTransport(d.transport.server)
    await SyncEngine(store: there, now: { clock.now }, transport: { _, _ in t }).sync()
    return there.board(d.b1)
  }
}

@MainActor @Test func aCardDroppedIntoALaneThatIsDraggedAtOnceIsPushedWithItsLaneAtTheDragsEnd() async {
  let L = id(0xa1)
  let d = await Setup(board([card(C1, 0, 0), card(C2, 480, 0)], [lane(L, 960, 0)]))
  let m = await MidSync(d), model = m.model
  model.begin()
  m.session.hold([C1])
  model.update(move(C1, 984))
  model.end("Move")
  model.begin()
  m.session.hold([L, C1])
  model.update {
    $0.lanes[0].x = 1440
    move(C1, 1464)(&$0)
  }
  m.binding.flush()
  await m.go()
  var b = await m.there()
  #expect(b.card(C1)?.x == 0)
  #expect(b.lane(L)?.x == 960)
  #expect(d.other.taken == [C1, L])
  model.end("Move Lane")
  await d.settle()
  b = await m.there()
  #expect(b.card(C1)?.x == 1464)
  #expect(b.lane(L)?.x == 1440)
  #expect(d.other.taken.isEmpty)
}

@MainActor @Test func aCardDroppedAndOpenedAtOnceIsPushedWhereItWasDroppedWhileItsEditIsOpen() async {
  let d = await Setup()
  let m = await MidSync(d), model = m.model
  model.begin()
  m.session.hold([C1])
  model.update(move(C1, 24))
  model.end("Move")
  model.begin()
  m.session.hold([C1])
  await m.go()
  #expect(await m.there().card(C1)?.x == 24)
  #expect(d.other.taken == [C1])
  model.end("Edit Card")
  await d.settle()
  #expect(d.other.taken.isEmpty)
}

@MainActor @Test func tickReleasesHoldsThatNoGestureOrFinishExplainsOnTheSecondIdleTick() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  model.begin()
  session.hold([C1])
  for _ in 0..<3 { d.collab.tick() }
  #expect(d.live.mine.count == 1)
  model.cancel()
  await d.settle()
  d.live.hold([C2])
  d.collab.tick()
  #expect(d.live.mine.count == 1)
  d.collab.tick()
  #expect(d.live.mine.isEmpty)
}

@MainActor @Test func holdBackIsTrueDuringAGestureThatAskedForAHoldTheRelayGoneToo() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  #expect(d.engine.holdBack?() == false)
  d.live.hold([C2])
  #expect(d.engine.holdBack?() == false)
  d.live.release()
  model.begin()
  #expect(d.engine.holdBack?() == false)
  session.hold([C1])
  #expect(d.engine.holdBack?() == true)
  d.relay.kick(d.relay.sockets[0], code: 1006)
  d.relay.run()
  #expect(!d.live.connected)
  #expect(d.engine.holdBack?() == true)
  model.end("Move")
  #expect(d.engine.holdBack?() == false)
}

@MainActor @Test func anEditEndingAGestureThatHeldNothingCountsAsAnEditOutsideAGesture() async {
  let d = await Setup()
  let (model, _) = d.open(d.b1)
  let before = d.pushes
  model.begin()
  model.update { $0.setColor([C1], 5) }
  model.end("Color")
  await d.settle()
  #expect(d.color(d.b1, C1) == 5)
  #expect(d.pushes == before + 1)
  #expect(d.other.overlay(on: d.b1) == [C1: ["color": .number(5)]])
}

@MainActor @Test func holdBackIsFalseWithoutALiveLayer() async {
  let d = await Setup()
  let (model, _) = d.open(d.b1)
  d.group.live = nil
  model.begin()
  #expect(d.engine.holdBack?() == false)
}

@MainActor @Test func aGestureThatHeldNothingAfterOneThatHeldCountsAsAnEditOutsideAGesture() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  model.begin()
  session.hold([C1])
  model.update(move(C1, 72))
  model.end("Move")
  await d.settle()
  let before = d.pushes
  model.begin()
  model.update { $0.setColor([C2], 5) }
  model.end("Color")
  d.clock.advance(0.2)
  await d.settle()
  #expect(d.pushes == before + 1)
  #expect(d.other.overlay(on: d.b1)[C2] == ["color": .number(5)])
}

@MainActor @Test func aClosedBoardNoLongerCountsAsBusyAndTheOthersStillDo() async {
  let d = await Setup()
  let (one, first) = d.open(d.b1), (two, _) = d.open(d.b2)
  one.begin()
  first.close()
  #expect(!d.collab.busy)
  two.begin()
  #expect(d.collab.busy)
}

@MainActor @Test(arguments: [false, true], [false, true])
func aCardHeldHereStaysAsTypedHereWhatOthersDidToItUnawaresBesideItOnceTheEditEnds(deleted: Bool, typed: Bool) async {
  let d = await Setup(), e = await Edit(d)
  if typed { e.type("t mine") }
  await elsewhere(d) { $0.apply([C1: deleted ? .deleted("card") : .fields(["text": .string("theirs")])]) }
  await d.engine.sync()
  await d.settle()
  #expect(!e.ended)
  e.type("t mine on")
  e.model.end("Edit Card")
  await d.settle()
  await d.engine.sync()
  #expect(await elsewhere(d) == ["C1 t mine on"] + (deleted ? [] : ["copy theirs"]))
}

@MainActor @Test func aCardChangedWhileThisDeviceWasAwayIsNotThisOnesThoughItAsksForItsHoldAgainFirst() async {
  let d = await Setup(), e = await Edit(d)
  d.transport.online = false
  d.relay.kick(d.relay.sockets[0], code: 1006)
  d.relay.run()
  e.type("t mine")
  await elsewhere(d) { $0.apply([C1: .fields(["text": .string("theirs")])]) }
  d.live.check(changed: true)
  d.relay.run()
  d.transport.online = true
  d.engine.retryNow()
  await d.settle()
  #expect(e.ended)
  await d.engine.sync()
  #expect(await elsewhere(d) == ["C1 theirs", "copy t mine"])
}

@MainActor @Test func anEditOpenWhileTheAppIsOutOfSightIsPushedOnlyOnceItHasItsHoldBack() async {
  let d = await Setup(), e = await Edit(d)
  let before = d.pushes
  d.live.close()
  d.relay.run()
  e.type("t mine")
  #expect(d.engine.holdBack?() == true)
  await d.engine.sync()
  d.live.connect()
  d.relay.run()
  await d.settle()
  #expect(d.other.taken == [C1])
  #expect(!e.ended)
  #expect(d.pushes == before)
}

@MainActor @Test func aCardAnotherDeviceTookWhileTheAppWasOutOfSightEndsThisOnesEditAlone() async {
  let d = await Setup(), e = await Edit(d)
  d.live.close()
  d.relay.run()
  e.type("t mine")
  d.other.hold([C1])
  d.relay.run()
  await d.engine.sync()
  d.live.connect()
  d.relay.run()
  await d.settle()
  #expect(e.ended)
  await d.engine.sync()
  #expect(await elsewhere(d) == ["C1 t", "copy t mine"])
}

// from here on the Mac's alone: the web ends an edit when its page is hidden

/// Seconds pass, as the app's timer has them.
@MainActor private func tick(_ d: Setup, _ n: Int = 1) async {
  for _ in 0..<n {
    d.clock.advance(1)
    d.collab.tick()
    await d.settle()
  }
}

@MainActor @Test func whatWasTypedGoesOutOnceNoWindowShowsUnderItsHoldAndTheEditGoesOnWhenOneShows() async {
  let d = await Setup(), e = await Edit(d)
  e.type("t mine")
  var held: [Set<String>] = []
  d.transport.beforePush = { held.append(d.other.taken) }
  d.collab.hide()
  await tick(d, 3)
  #expect(await elsewhere(d) == ["C1 t mine"])
  #expect(held == [[C1]])
  #expect(d.other.taken.isEmpty)
  #expect(!d.live.connected)
  #expect(!e.ended)
  let calls = d.transport.log.count
  for _ in 0..<3600 {
    d.clock.advance(1)
    d.collab.tick()
  }
  await d.settle()
  #expect(d.transport.log.count == calls)
  d.collab.show()
  await tick(d)
  #expect(d.other.taken == [C1])
  let before = d.pushes
  e.type("t mine on")
  await d.engine.sync()
  #expect(d.pushes == before)
  #expect(!e.ended)
  e.model.end("Edit Card")
  await d.settle()
  #expect(await elsewhere(d) == ["C1 t mine on"])
}

@MainActor @Test(arguments: [false, true])
func whatWasTypedOfflineGoesOutWithNoWindowShowingOnceTheNetworkIsBack(taken: Bool) async {
  let d = await Setup(), e = await Edit(d)
  d.transport.online = false
  d.relay.kick(d.relay.sockets[0], code: 1006)
  d.relay.run()
  e.type("t mine")
  d.collab.hide()
  await tick(d, 20)
  #expect(await elsewhere(d) { if taken { $0.apply([C1: .fields(["text": .string("theirs")])]) } } == [taken ? "C1 theirs" : "C1 t"])
  d.transport.online = true
  await tick(d, 20)
  #expect(await elsewhere(d) == (taken ? ["C1 theirs", "copy t mine"] : ["C1 t mine"]))
  #expect(!d.live.connected)
  #expect(e.ended == taken)
}

@MainActor @Test(arguments: [false, true])
func aCardAnotherDeviceTookAndLeftWhileNoWindowShowedHasEveryTextOnce(typedAfter: Bool) async {
  let d = await Setup(), e = await Edit(d)
  e.type("t mine")
  d.collab.hide()
  await tick(d, 3)
  // into a window covered by another
  if typedAfter { d.transport.online = false; e.type("t mine more") }
  await elsewhere(d) { $0.apply([C1: .fields(["text": .string("t mine theirs")])]) }
  d.transport.online = true
  d.collab.show()
  await tick(d, 3)
  #expect(e.ended)
  await d.engine.sync()
  #expect(await elsewhere(d) == ["C1 t mine theirs"] + (typedAfter ? ["copy t mine more"] : []))
}

@MainActor @Test func aCardMadeButNotTypedInStaysHereWhileNoWindowShows() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  model.begin()
  var c = ""
  model.update { c = $0.addCard(x: 960, y: 0) }
  session.hold([c])
  await d.settle()
  d.collab.hide()
  await tick(d, 3)
  #expect(await elsewhere(d) == ["C1 t"])
}

@MainActor @Test func whatAnotherWasSeenToFinishStaysWhileAnEditIsOpenHereAndGivesWayToTheMergeAtItsEnd() async {
  let d = await Setup()
  let C4 = id(0xc4)
  let (model, session) = d.open(d.b1), binding = d.bindings[0]
  d.store.onChange = { _, remote in if remote { binding.pull() } }
  model.begin()
  session.hold([C1])
  await d.settle()
  let shown = { model.board.overlaid(session.overlay()).cards.map { "\($0.id == C1 ? 1 : $0.id == C2 ? 2 : $0.id == C3 ? 3 : 4) \($0.text) \(Int($0.x))" } }
  /// Bo does `live` to `cid` in a gesture seen here, and `edit` is what his push brings.
  func bo(_ cid: String, _ live: LiveFields, _ edit: Change, _ saw: [String]) async {
    d.other.hold([cid])
    d.other.sendLive(board: d.b1, items: [cid: live], caret: nil)
    d.relay.run()
    d.clock.advance(1)
    #expect(shown() == saw, "while he does it")
    await elsewhere(d) { $0.apply([cid: edit]) }
    await d.engine.sync()
    d.other.release()
    await d.settle()
    d.clock.advance(5)
    #expect(d.live.overlay(on: d.b1).isEmpty)
    #expect(shown() == saw, "once he is done")
  }
  func new(_ cid: String, _ text: String) -> Change {
    .fields(Records.card(Card(id: cid, x: 0, y: 0, w: 240, text: text, color: 1), board: d.b1, order: "z").fields)
  }
  let was = model.board.card(C1)!.text
  await bo(C2, ["text": .string("th")], .fields(["text": .string("th")]), ["1 \(was) 0", "2 th 480"])
  await bo(C2, ["pos": Records.pair(960, 0)], .fields(["pos": Records.pair(960, 0)]), ["1 \(was) 0", "2 th 960"])
  await bo(C4, ["kind": .string("card"), "pos": Records.pair(0, 480), "text": .string("new")], new(C4, "new"), ["1 \(was) 0", "2 th 960", "4 new 0"])
  await bo(C2, ["gone": .bool(true)], .deleted("card"), ["1 \(was) 0", "4 new 0"])
  // a card he changed unseen waits
  await elsewhere(d) { $0.apply([C3: new(C3, "t")]) }
  await d.engine.sync()
  #expect(shown() == ["1 \(was) 0", "4 new 0"])
  model.update { $0.setText(C1, "t mine") }
  model.end("Edit Card")
  await d.settle()
  #expect(Set(shown()) == ["1 t mine 0", "4 new 0", "3 t 0"])
  model.update { $0.setText(C4, "newer") }
  #expect(shown().contains("4 newer 0"))
}

@MainActor @Test func aCardTakenHereAsItsOtherHolderFinishedItFollowsThisDevicesHand() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1), binding = d.bindings[0]
  d.store.onChange = { _, remote in if remote { binding.pull() } }
  let x = { model.board.overlaid(session.overlay()).card(C2)?.x }
  d.other.hold([C2])
  d.other.sendLive(board: d.b1, items: [C2: ["pos": Records.pair(960, 0)]], caret: nil)
  d.relay.run()
  d.clock.advance(1)
  #expect(x() == 960)
  d.other.release()
  await elsewhere(d) { $0.apply([C2: .fields(["pos": Records.pair(960, 0)])]) }
  model.begin()
  session.hold([C2])
  model.update(move(C2, 720))
  await d.engine.sync()
  await d.settle()
  #expect(x() == 720)
}

/// What Bo does to the card on top of a lane's stack of three, or to the last, while a card is open here; then where the
/// press comes that ends the edit, and which card shows on top there.
private struct Theirs: Sendable, CustomTestStringConvertible {
  var testDescription: String
  var item: String
  var fields: LiveFields
  var at: Point
  var takes: String

  static let top = id(1), middle = id(2), last = id(3)
  static let all = [
    Theirs(testDescription: "moved there", item: top, fields: ["pos": Records.pair(480, 240)], at: Point(x: 490, y: 250), takes: top),
    Theirs(testDescription: "moved onto another, which it hides", item: last, fields: ["pos": Records.pair(24, 72)], at: Point(x: 40, y: 90), takes: last),
    Theirs(testDescription: "deleted above it", item: top, fields: ["gone": .bool(true)], at: Point(x: 40, y: 160), takes: middle),
    Theirs(testDescription: "lengthened above it", item: top, fields: ["text": .string("t\n\n\n")], at: Point(x: 40, y: 230), takes: last),
    Theirs(testDescription: "moved away above it", item: top, fields: ["pos": Records.pair(480, 240)], at: Point(x: 40, y: 160), takes: middle),
  ]
}

/// The Mac's two windows on one board: what is written in one is held until the other drags something, then pushed, and
/// only the dragged card is held on.
@MainActor @Test func aDragInAnotherWindowPushesAndLetsGoOfWhatWasWrittenThenHoldsItsOwn() async {
  let d = await Setup(), (model, session) = d.open(d.b1), a = CanvasCore(model: model), b = CanvasCore(model: model)
  for c in [a, b] { c.hold = { session.hold($0) } }
  a.view.finish = { model.end("Edit Card") }
  model.act(a.view)
  model.begin()
  session.hold([C1])
  model.update { $0.setText(C1, "written") }
  await d.settle()
  b.press(at: Point(x: 490, y: 10))
  await d.settle()
  #expect(d.other.taken == [C1] && d.other.overlay(on: d.b1)[C1]?["text"] == .string("written"), "a press alone")
  let pushes = d.pushes
  b.dragged(to: Point(x: 490, y: 250))
  await d.settle()
  #expect(d.other.taken == [C2] && d.pushes == pushes + 1 && d.live.mine == [C2])
  #expect(d.store.board(d.b1).card(C1)?.text == "written" && d.store.board(d.b1).card(C2)?.y == 0)
  b.release()
  await d.settle()
  #expect(d.other.taken.isEmpty && !d.collab.busy && d.store.pending.isEmpty && d.store.board(d.b1).card(C2)?.y == 240)
}

/// The window's order: it aims the press, ends the edit, and hands the press on.
@MainActor @Test(arguments: Theirs.all, [false, true]) private func thePressThatEndsAnEditTakesTheCardThatShowsThereWhateverAnotherDid(theirs: Theirs, drags: Bool) async {
  let texts = [C1: "t", Theirs.top: "t", Theirs.middle: "middle", Theirs.last: "last"]
  let d = await Setup(board([card(C1, 960, 0), card(Theirs.top, 24, 72), card(Theirs.middle, 24, 144, "middle"), card(Theirs.last, 24, 216, "last")],
                            [lane(id(9), 0, 0, 288)]))
  let (model, session) = d.open(d.b1), binding = d.bindings[0], core = CanvasCore(model: model)
  func height(_ c: Card) -> Double { 24 + 24 * Double(c.text.split(separator: "\n", omittingEmptySubsequences: false).count) }
  core.shown = { model.board.overlaid(session.overlay()) }
  // read from a copy: stacking asks for heights while the board changes
  var heights: [String: Double] = [:]
  core.drawnRect = { $0.rect(height: height($0)) }
  core.heightOf = { heights[$0] ?? 48 }
  binding.restack = { b in
    heights = Dictionary(b.cards.map { ($0.id, height($0)) }) { $1 }
    b.gravity { heights[$0]! }
  }
  d.store.onChange = { _, remote in if remote { binding.pull() } }
  model.begin()
  session.hold([C1])
  model.update { $0.setText(C1, "t mine") }
  await d.settle()
  d.other.hold([theirs.item])
  d.other.sendLive(board: d.b1, items: [theirs.item: theirs.fields], caret: nil)
  d.relay.run()
  d.clock.advance(1)
  // drawn while he does it
  #expect(core.shown() != model.board)
  await elsewhere(d) { $0.apply([theirs.item: theirs.fields["gone"] == nil ? .fields(theirs.fields) : .deleted("card")]) }
  await d.engine.sync()
  d.other.release()
  await d.settle()
  d.clock.advance(5)
  let was = core.shown().card(theirs.takes)!

  let hit = core.hit(at: theirs.at)
  model.end("Edit Card")
  core.press(at: theirs.at, on: hit)
  #expect(core.selection == [theirs.takes])
  if drags {
    core.dragged(to: Point(x: theirs.at.x + 240, y: theirs.at.y + 480))
    let drawn = core.scene.cards.first { $0.id == theirs.takes }!
    #expect([drawn.x, drawn.y] == [was.x + 240, was.y + 480], "it stays under the pointer")
  }
  core.release()
  var left = texts.merging([C1: "t mine"]) { $1 }
  left[theirs.item] = theirs.fields["gone"] != nil ? nil : theirs.fields["text"]?.string ?? left[theirs.item]
  if drags {
    #expect(model.board.card(theirs.takes).map { [$0.x, $0.y] } == [was.x + 240, was.y + 480])
  } else {
    core.deleteSelection()
    left[theirs.takes] = nil
  }
  await d.settle()
  #expect(Dictionary(uniqueKeysWithValues: model.board.cards.map { ($0.id, $0.text) }) == left)
  #expect(Dictionary(uniqueKeysWithValues: d.store.board(d.b1).cards.map { ($0.id, $0.text) }) == left)
}

@MainActor @Test func aPressOnACardThatWentWithTheEditsEndTakesNoOther() {
  let core = CanvasCore(model: BoardModel(board: board([card("blank", 24, 72, ""), card("below", 24, 144)], [lane("l", 0, 0, 288)])))
  core.heightOf = h48
  core.model.begin()
  let hit = core.hit(at: Point(x: 40, y: 90))
  core.model.update {
    $0.finishEdit("blank")
    $0.gravity(h48)
  }
  core.model.end("New Card")
  core.press(at: Point(x: 40, y: 90), on: hit)
  #expect(core.board.cards.map(\.id) == ["below"])
  #expect(core.selection.isEmpty)
}

/// The app runs on until `sending` is done, for 100 turns at most.
@MainActor private func runOn(_ d: Setup, _ sending: Task<Void, Never>?) async {
  var done = false
  Task {
    await sending?.value
    done = true
  }
  for _ in 0..<100 where !done {
    try? await Task.sleep(for: .milliseconds(1))
    if !done { d.relay.run() }
  }
}

/// The edit ends and the app quits, its windows gone: once `quit` is done, or 100 turns later, the process ends, and what
/// it had not sent by then is lost.
@MainActor private func quit(_ d: Setup, _ e: Edit) async {
  e.model.end("Edit Card")
  d.live.onChange = { d.collab.hide() }
  await runOn(d, d.collab.quit())
  d.transport.online = false
  d.relay.queue = []
  d.relay.kick(d.relay.sockets[0], code: 1006)
  d.relay.run()
}

@MainActor @Test(arguments: [false, true])
func whatWasTypedAsTheAppQuitsIsPushedUnderItsHoldAndToldToOthersBeforeTheProcessEnds(behindABackOff: Bool) async {
  let d = await Setup(), e = await Edit(d)
  if behindABackOff {
    d.transport.online = false
    await d.engine.sync()
    d.transport.online = true
  }
  var held: [Set<String>] = [], told: [Int] = []
  d.transport.beforePush = { held.append(d.other.taken) }
  d.other.onPushed = { _, p in told.append(p?.records.count ?? 0) }
  e.type("t mine")
  await quit(d, e)
  #expect(await elsewhere(d) == ["C1 t mine"])
  #expect(held == [[C1]])
  #expect(told == [1])
  #expect(d.other.taken.isEmpty)
}

/// The Mac sleeps once `sleep` is done, or 100 turns later: nothing it sends from then on arrives, though no one is told.
@MainActor private func sleep(_ d: Setup) async {
  let socket = d.relay.sockets[0]
  for b in d.bindings { b.flush() }
  await runOn(d, d.collab.sleep())
  d.transport.online = false
  socket.halfOpen = true
  d.clock.advance(3600)
  d.relay.sweep()
  d.relay.run()
}

/// The Mac wakes, as the app takes it.
@MainActor private func wake(_ d: Setup) async {
  d.transport.online = true
  d.engine.retryNow()
  d.live.check(changed: true)
  d.collab.show()
  await tick(d, 3)
}

@MainActor @Test(arguments: [false, true])
func whatWasTypedAsTheMacSleepsIsPushedAndToldToOthersBeforeItDoesAndTheEditGoesOnWhenItWakes(behindABackOff: Bool) async {
  let d = await Setup(), e = await Edit(d)
  if behindABackOff {
    d.transport.online = false
    await d.engine.sync()
    d.transport.online = true
  }
  var held: [Set<String>] = [], told: [Int] = []
  d.transport.beforePush = { held.append(d.other.taken) }
  d.other.onPushed = { _, p in told.append(p?.records.count ?? 0) }
  e.type("t mine")
  await sleep(d)
  #expect(await elsewhere(d) == ["C1 t mine"])
  #expect(held == [[C1]])
  #expect(told == [1])
  #expect(d.other.taken.isEmpty)
  await wake(d)
  #expect(!e.ended)
  #expect(d.other.taken == [C1])
  let before = d.pushes
  e.type("t mine on")
  await d.engine.sync()
  #expect(d.pushes == before)
  e.model.end("Edit Card")
  await d.settle()
  #expect(await elsewhere(d) == ["C1 t mine on"])
}

@MainActor @Test(arguments: [false, true])
func whatWasTypedOfflineAsTheMacSleepsIsStillThereWhenItWakes(taken: Bool) async {
  let d = await Setup(), e = await Edit(d)
  d.transport.online = false
  e.type("t mine")
  await sleep(d)
  #expect(await elsewhere(d) { if taken { $0.apply([C1: .fields(["text": .string("theirs")])]) } } == [taken ? "C1 theirs" : "C1 t"])
  await wake(d)
  #expect(e.ended == taken)
  if !taken { e.model.end("Edit Card") }
  await d.settle()
  await d.engine.sync()
  #expect(await elsewhere(d) == (taken ? ["C1 theirs", "copy t mine"] : ["C1 t mine"]))
}

@MainActor @Test func aCardMadeButNotTypedInStaysHereAsTheMacSleeps() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1)
  model.begin()
  var c = ""
  model.update { c = $0.addCard(x: 960, y: 0) }
  session.hold([c])
  await d.settle()
  await sleep(d)
  #expect(await elsewhere(d) == ["C1 t"])
}

// MARK: what another is writing makes room on this screen alone (#645), as web/test/other-grows.test.ts

private let (A, B, C, L) = (id(0xa1), id(0xb2), id(0xd4), id(0x11))
private func lines(_ id: String, _ n: Int) -> String { ([id] + Array(repeating: "more", count: n - 1)).joined(separator: "\n") }
private let lower = [A: 72.0, B: 264, C: 336]

/// A device with cards A, B and C in a lane, its board open and drawn by a CanvasCore, and Bo's, who writes in A.
@MainActor private final class Two {
  let d: Setup
  let model: BoardModel
  let canvas: CanvasCore
  var b1: String { d.b1 }
  var drawn: [String: Double] { Dictionary(uniqueKeysWithValues: canvas.shown().cards.map { ($0.id, $0.y) }) }
  var places: [String: Double] { Dictionary(uniqueKeysWithValues: model.board.cards.map { ($0.id, $0.y) }) }
  /// What this device has stored, and has sent or would send, of the cards' places.
  var kept: String { "\(places.sorted { $0.key < $1.key }.map(\.value)) \(d.store.board(b1).cards.map(\.y)) \(d.store.board(b1).lanes[0].h) \(d.store.pending.count) \(d.pushes)" }

  init(h: Double = 720, more: [Card] = []) async {
    d = await Setup(board([card(A, 24, 72, "a"), card(B, 24, 144, "b"), card(C, 24, 216, "c")] + more, [lane(L, 0, 0, 288, h)]))
    let (model, session) = d.open(d.b1), binding = d.bindings[0]
    self.model = model
    let heights = { (b: Board) -> HeightOf in { id in Double(24 * (1 + (b.card(id)?.text.split(separator: "\n").count ?? 1))) } }
    binding.restack = { $0.gravity(heights($0)) }
    canvas = CanvasCore(model: model)
    // by the store's lines, as the model's board is not to be read while it changes
    canvas.heightOf = { [store = d.store, b1 = d.b1] in heights(store.board(b1))($0) }
    canvas.overlay = { session.overlay() }
    d.store.onChange = { _, remote in if remote { binding.pull() } }
  }

  /// The cards' places and the lane's length in the model, in the store and as a new device pulls them, with what is yet
  /// to push, the pushes made and whether there is a step to undo.
  func all() async -> String {
    await d.settle()
    var state = SpaceState()
    (state.server, state.space, state.secret) = (d.store.state.server, d.store.state.space, d.store.state.secret)
    let new = Store(state: state), clock = d.clock, t = FakeTransport(d.transport.server)
    await SyncEngine(store: new, now: { clock.now }, transport: { _, _ in t }).sync()
    func of(_ b: Board) -> String { "\(b.cards.sorted { $0.id < $1.id }.map { [$0.x, $0.y] }) \(b.lanes[0].h)" }
    return "model \(of(model.board)) store \(of(d.store.board(b1))) sent \(of(new.board(b1))) pending \(d.store.pending.count) pushes \(d.pushes) undo \(model.undoManager.canUndo)"
  }

  /// Bo has typed `n` lines into card A.
  func types(_ n: Int) {
    d.other.hold([A])
    d.other.sendLive(board: b1, items: [A: ["text": .string(lines("a", n))]], caret: nil)
    d.relay.run()
    d.clock.advance(1)
  }

  /// Bo ends the edit without a change.
  func givesUp() async {
    d.other.release()
    await d.settle()
    d.clock.advance(5)
  }

  /// Bo's edit ends with `n` lines in card A, saved and pulled here.
  func saves(_ n: Int) async {
    await elsewhere(d) { $0.apply([A: .fields(["text": .string(lines("a", n))])]) }
    await d.engine.sync()
    await givesUp()
    #expect(d.live.overlay(on: b1).isEmpty)
  }
}

@MainActor @Test func theCardsBelowOneAnotherWritesInStandBelowItAsItGrowsAndShrinksAndNothingOfItIsKeptOrSent() async {
  let t = await Two(), kept = t.kept, at = t.places
  t.types(6)
  #expect(t.drawn == lower, "five lines added")
  #expect(t.canvas.hit(at: Point(x: 144, y: 280)).card == B, "a click hits B where it is drawn")
  t.types(1)
  #expect(t.drawn == at, "and removed")
  t.types(6)
  #expect(t.drawn == lower)
  #expect(t.kept == kept)
  await t.givesUp()
  #expect(t.drawn == at, "given up")
  #expect(t.kept == kept)
  t.types(6)
  await t.saves(6)
  #expect(t.drawn == lower && t.places == lower, "saved")
  #expect(t.d.store.pending.isEmpty)
}

@MainActor @Test func aLaneNoLongerThanItsCardsIsDrawnLongerWhileAnotherWritesInIt() async {
  let t = await Two(h: 288)
  t.types(6)
  #expect(t.canvas.shown().lanes[0].h == 408)
  #expect(t.model.board.lanes[0].h == 288)
  t.types(1)
  #expect(t.canvas.shown().lanes[0].h == 288)
  t.types(6)
  await t.saves(6)
  #expect(t.canvas.shown().lanes[0].h == 408)
}

@MainActor @Test func theCardOneWritesInGoesLowerOnTheBoardWithThoseAnothersLinesPush() async {
  let t = await Two()
  t.d.bindings[0].editing = { C }
  t.model.begin()
  t.model.update { $0.setText(C, "typed") }
  let kept = t.places
  t.types(6)
  #expect(t.drawn == lower)
  #expect(t.places == kept)
  t.model.update { $0.setText(C, "typed on") }
  #expect(t.drawn == lower)
  await t.saves(6)
  #expect(t.places == lower && t.model.inGesture)
}

@MainActor @Test func aCardDraggedBelowOneAnotherWritesInIsTakenWhereItIsDrawnAndLandsWhereItIsLetGo() async {
  let t = await Two()
  t.types(6)
  // C, drawn at 336, to between A and B, drawn at 264
  t.canvas.press(at: Point(x: 144, y: 360))
  t.canvas.dragged(to: Point(x: 144, y: 264))
  #expect(t.canvas.held.ids == [C], "taken up where it was drawn")
  #expect(t.drawn == [A: 72, B: 336, C: 240], "B makes room below A's lines")
  t.types(8)
  t.canvas.dragged(to: Point(x: 144, y: 265))
  #expect(t.drawn == [A: 72, B: 384, C: 240], "and for more of them, at the mouse's next move")
  t.types(6)
  t.canvas.release()
  #expect(t.drawn == [A: 72, B: 336, C: 264], "let go")
  #expect(t.places == [A: 72, B: 216, C: 144], "stored as without the other's lines")
  await t.d.settle()
  await t.saves(6)
  #expect(t.places == [A: 72, B: 336, C: 264] && t.drawn == t.places)
}

private let (FAR, BELOW) = (id(0xf5), id(0xe6))

@MainActor @Test func twoCardsHeldByTheLowerOneGoIntoTheLaneTogetherAboveACardAnotherWritesIn() async {
  let t = await Two(more: [card(FAR, 960, 144, "far"), card(BELOW, 960, 216, "below")])
  t.types(6)
  t.canvas.selection = [FAR, BELOW]
  // by the lower one onto the lane's first place, the other above the lane
  t.canvas.press(at: Point(x: 1080, y: 240))
  t.canvas.dragged(to: Point(x: 144, y: 72))
  #expect(t.drawn == [FAR: -24, BELOW: 48, A: 216, B: 408, C: 480], "room for both")
  t.canvas.release()
  #expect(t.drawn == [FAR: 72, BELOW: 144, A: 216, B: 408, C: 480], "let go")
  #expect(t.places == [FAR: 72, BELOW: 144, A: 216, B: 288, C: 360], "stored as without the other's lines")
}

/// The `n`th drag here that has nothing to do with the lines another adds, C standing at `cy`: C or a card far from the
/// lane moved and let go where it was, or that card dragged farther.
@MainActor private func drag(_ n: Int, _ t: Two, _ cy: Double) {
  let c = t.canvas, from = n == 0 ? Point(x: 144, y: cy + 24) : Point(x: 1080, y: 168)
  c.press(at: from)
  c.dragged(to: n == 2 ? Point(x: 1200, y: 600) : Point(x: from.x, y: from.y + 4))
  #expect(c.held.ids == [n == 0 ? C : FAR])
  if n < 2 { c.dragged(to: from) }
  c.release()
}

@MainActor @Test(arguments: [0, 1, 2], [false, true])
private func aDragWhileAnotherAddsLinesInALaneNoLongerThanItsCardsLeavesAllAsWithoutThemOnceTheyAreTakenOut(n: Int, below: Bool) async {
  let more = [card(FAR, 960, 144, "far")] + (below ? [card(BELOW, 24, 312, "below")] : [])
  let alone = await Two(h: 288, more: more)
  drag(n, alone, 216)
  let want = await alone.all()
  #expect(alone.model.board.lanes[0].h == 288)
  let t = await Two(h: 288, more: more)
  t.types(6)
  #expect(t.canvas.shown().lanes[0].h == (below ? 480 : 408))
  drag(n, t, 336)
  await t.d.settle()
  await t.givesUp()
  #expect(await t.all() == want)
  #expect(t.drawn == t.places && t.canvas.shown().lanes[0].h == t.model.board.lanes[0].h)
}

@MainActor @Test(arguments: [false, true])
private func aCardLetGoInThePartOfALaneThatIsOnlyDrawnLandsInTheLaneWhichIsThenAsLongAsItsCardsNeed(below: Bool) async {
  let more = [card(FAR, 960, 144, "far")] + (below ? [card(BELOW, 24, 312, "below")] : [])
  // as let go at the lane's end without the other's lines
  let alone = await Two(h: 288, more: more)
  alone.canvas.press(at: Point(x: 1080, y: 168))
  alone.canvas.dragged(to: Point(x: 144, y: 288))
  alone.canvas.release()
  let want = await alone.all()
  #expect(alone.places == [A: 72, B: 144, C: 216, FAR: 288].merging(below ? [BELOW: 360] : [:]) { $1 })
  #expect(alone.model.board.lanes[0].h == (below ? 432 : 360))
  let t = await Two(h: 288, more: more)
  t.types(6)
  t.canvas.press(at: Point(x: 1080, y: 168))
  t.canvas.dragged(to: Point(x: 144, y: 384))
  t.canvas.release()
  #expect(t.drawn == [A: 72, B: 264, C: 336, FAR: 408].merging(below ? [BELOW: 480] : [:]) { $1 }, "let go below C as drawn")
  await t.d.settle()
  await t.givesUp()
  #expect(await t.all() == want)
}

@MainActor @Test func aSelectionBoxTakesTheCardsWhereTheyAreDrawnBelowTheLinesAnotherIsAdding() async {
  let t = await Two()
  t.types(6)
  func box(_ y0: Double, _ y1: Double) -> Set<String> {
    t.canvas.press(at: Point(x: 400, y: y0))
    t.canvas.dragged(to: Point(x: 100, y: y1))
    defer { t.canvas.release() }
    return t.canvas.selection
  }
  #expect(box(270, 300) == [B], "B is drawn there, and nothing stored")
  #expect(box(200, 230) == [A], "A's lines as typed, where B and C are stored")
  #expect(box(150, 400) == [A, B, C])
}

@MainActor @Test func withoutALiveLayerWhatAnotherTypedIntoACardTakesThisOnesPlace() async {
  let d = await Setup()
  d.group.live = nil
  await elsewhere(d) { $0.apply([C1: .fields(["text": .string("theirs")])]) }
  await d.engine.sync()
  #expect(d.store.board(d.b1).cards.map(\.text).sorted() == ["t", "theirs"])
  #expect(d.store.board(d.b1).cards.first { $0.id == C1 }?.text == "theirs")
}

/// The web ends an edit when its page is hidden: the Mac's alone.
@MainActor @Test func theAppHasQuitOnlyOnceTheRelayHasHeardItLetGo() async {
  let d = await Setup(), e = await Edit(d)
  e.type("t mine")
  e.model.end("Edit Card")
  var done = false
  let quitting = d.collab.quit()
  Task {
    await quitting.value
    done = true
  }
  // the server answers, the relay not yet
  try? await Task.sleep(for: .milliseconds(20))
  #expect(!done)
  await runOn(d, quitting)
  await d.settle()
  #expect(done && d.other.taken.isEmpty)
}

@MainActor @Test func aMoveStillToBePushedAsTheAppQuitsIsToldToOthersThoughItsWindowsAreGone() async {
  let d = await Setup(), e = await Edit(d)
  var told: [Int] = []
  d.other.onPushed = { _, p in told.append(p?.records.count ?? 0) }
  e.model.update(move(C1, 240))
  e.model.end("Move")
  let quitting = d.collab.quit()
  d.collab.hide()
  await runOn(d, quitting)
  await d.settle()
  #expect(told == [1])
}

@MainActor @Test func withNoWindowShowingAndTheRelayNotYetBackTheAppDoesNotAskTheServerEverySecond() async {
  let d = await Setup(), e = await Edit(d)
  d.live.close()
  d.relay.run()
  e.type("t mine")
  d.collab.hide()
  await d.settle()
  d.live.close()
  let calls = d.transport.log.count
  for _ in 0..<5 {
    d.collab.tick()
    for _ in 0..<200 { await Task.yield() }
  }
  #expect(d.transport.log.count == calls)
}

@MainActor @Test func whatAnotherWasSeenToFinishStaysThoughItsPushComesAfterHeLetGo() async {
  let d = await Setup()
  let (model, session) = d.open(d.b1), binding = d.bindings[0]
  d.store.onChange = { _, remote in if remote { binding.pull() } }
  let text = { model.board.overlaid(session.overlay()).card(C2)?.text }
  func edit() async {
    model.begin()
    session.hold([C1])
    await d.settle()
  }
  await edit()
  d.other.hold([C2])
  d.other.sendLive(board: d.b1, items: [C2: ["text": .string("th")]], caret: nil)
  d.relay.run()
  d.clock.advance(1)
  #expect(text() == "th")
  d.other.release()
  d.relay.run()
  d.clock.advance(5)
  _ = session.overlay()
  await elsewhere(d) { $0.apply([C2: .fields(["text": .string("th")])]) }
  await d.engine.sync()
  #expect(text() == "th")
  model.end("Edit Card")
  await d.settle()
  #expect(text() == "th", "the merge, drawn")
  // what he changes unseen during a later edit waits, though he was seen on this card before
  await edit()
  #expect(text() == "th")
  await elsewhere(d) { $0.apply([C2: .fields(["text": .string("later")])]) }
  await d.engine.sync()
  #expect(text() == "th")
}
