import Foundation

/// The glue between a space group's engine, live layer and gesture holds and the boards open on it, as the web's
/// collab.js; the app keeps visibility, drawing and windows. While a gesture holds items, what it changes goes live; at
/// its end the board is pushed at once, then let go. Any other edit, an edit ending a gesture that held nothing included,
/// is pushed at once and, when its push goes now, shown on others' screens ahead of it.
@MainActor public final class Collab {
  public let group: Spaces.Group
  let holds: GestureHolds
  private var sessions: [Session] = []
  private var hidden = false
  /// What gestures held whose finish is not through: pushed, though a gesture open by now may hold it again.
  private var dropped: Set<String> = []

  /// `holds` is shared by the device's groups.
  public init(group: Spaces.Group, holds: GestureHolds) {
    self.group = group
    self.holds = holds
    // others follow a held gesture live, and see its intermediate states pushed as changes they restack around; with the
    // relay gone, someone else may hold its items by now; with no window showing, nobody is active in it. What a
    // gesture that ended changed goes all the same, as others wait for it (#704), without what the open ones hold: of
    // that, only what an open gesture took up again alone, not what it carries with more, as a lane dragged at once
    // carries the card dropped into it
    group.engine.holdBack = { [weak self] in self.map { $0.guarded && !holds.finishing($0.group.space ?? "") } ?? false }
    group.engine.withheld = { [weak self] id in
      guard let self, guarded else { return false }
      return sessions.contains { $0.held.map { $0.contains(id) && !$0.isSubset(of: self.dropped) } ?? false }
    }
    group.store.keeps = { [weak self] id in
      guard let self, let live = self.group.live else { return false }
      return live.current && live.mine.contains(id) && sessions.contains { $0.binding?.editing() == id }
    }
  }

  /// Whether a board open on the group is in a gesture.
  public var busy: Bool { sessions.contains { $0.model?.inGesture == true } }

  /// Whether a gesture others follow live is under way.
  private var guarded: Bool {
    guard let live = group.live else { return false }
    return busy && !live.mine.isEmpty && !(hidden && live.current)
  }

  /// What the gestures not finished yet hold.
  var kept: Set<String> { Set(sessions.flatMap { $0.held ?? [] }) }

  /// What a gesture shows others of `ids` between `start` and `now` on board `id`.
  public typealias Items = (_ start: Board, _ now: Board, _ ids: Set<String>, _ id: String) -> [String: LiveFields]

  /// Board `id` open in `model` and `binding`, whose `afterEdit` and `afterGesture` the session takes; `caret` is where
  /// a gesture's text caret is.
  public func open(_ id: String, model: BoardModel, binding: BoardBinding, caret: @escaping () -> Caret? = { nil },
                   items: @escaping Items = Records.liveFields) -> Session {
    let s = Session(self, id, model, binding, caret, items)
    sessions.append(s)
    binding.taken = { [weak group] in group?.live?.taken ?? [] }
    binding.shown = { model.board.overlaid(s.overlay()) }
    // a gesture's end finishes even after the board closed, as a window closed mid-edit does
    binding.afterEdit = { s.edited() }
    binding.afterGesture = { s.ended() }
    return s
  }

  /// A window shows a board of the group, or the list.
  public func show() {
    hidden = false
    group.live?.connect()
  }

  /// No window does, maybe for hours: what was typed is pushed under its hold, by `tick` once the network allows, then
  /// the live layer closes, so that others can take the card.
  public func hide() {
    guard !hidden else { return }
    hidden = true
    for s in sessions { s.binding?.flush() }
    guard typed else { group.live?.close(); return }
    Task { await group.engine.sync() }
  }

  /// The app quits, its edits ended and saved: what the server lacks goes now, back-off or not, then what is held is let
  /// go. Done once the relay has heard of both; the app waits for it only so long.
  public func quit() -> Task<Void, Never> {
    // the windows' going leaves the live layer open, for others to be told of the push
    hidden = true
    group.engine.retryNow()
    return Task {
      await group.engine.sync()
      group.live?.release()
      while group.live?.holding == true { try? await Task.sleep(for: .milliseconds(5)) }
    }
  }

  /// The Mac is about to sleep: as `quit`, but an edit stays open, and `show` asks for its hold again. Nil when nothing
  /// is to go, as with a new card not typed in.
  public func sleep() -> Task<Void, Never>? {
    guard typed || !busy else { return nil }
    hidden = true
    group.engine.retryNow()
    return Task {
      await group.engine.sync()
      // the Mac may have slept and woken meanwhile, at any wait here
      guard hidden, !typed, let live = group.live, live.holding else { return }
      live.lend()
      while hidden, live.holding { try? await Task.sleep(for: .milliseconds(5)) }
      if hidden { live.close() }
    }
  }

  /// Whether a held card has text the server lacks.
  private var typed: Bool {
    group.live?.mine.contains { id in
      group.store.state.records[id].map { Merge.textChanged($0.current, $0.base ?? Record([:])) } == true
    } == true
  }

  /// About once a second: the live layer's tick, and holds let go that no gesture or finish explains.
  public func tick() {
    guard let live = group.live, let space = group.space else { return }
    if hidden && typed {
      live.connect()
      if group.engine.failures > 0 { Task { await group.engine.sync() } }
    } else if hidden {
      live.close()
    }
    live.tick()
    holds.sweep(space, holding: !live.mine.isEmpty, busy: busy) { live.release() }
  }

  @MainActor public final class Session {
    let collab: Collab
    let id: String
    weak var model: BoardModel?
    weak var binding: BoardBinding?
    let caret: () -> Caret?
    let items: Items
    /// The model was in a gesture at the last edit, and in which of its gestures.
    private var gesturing = false
    private var gesture = 0
    /// The board the gesture under way began on.
    private var began: Board?
    /// What a gesture asked to hold and has not finished yet.
    fileprivate var held: Set<String>?
    /// The fields others were seen changing live since no gesture was under way here, by item.
    private var watched: [String: Set<String>] = [:]

    init(_ collab: Collab, _ id: String, _ model: BoardModel, _ binding: BoardBinding, _ caret: @escaping () -> Caret?, _ items: @escaping Items) {
      self.collab = collab
      self.id = id
      self.model = model
      self.binding = binding
      self.caret = caret
      self.items = items
    }

    /// Asks the relay to hold `ids` for the gesture starting.
    public func hold(_ ids: Set<String>) {
      guard let live = collab.group.live else { return }
      next()
      held = (held ?? []).union(ids)
      live.hold(ids)
      // what the gesture did before it held, such as making the card it edits, shows now rather than at its next change
      edited()
    }

    /// After every change to the model, after the binding's own handling.
    public func edited() {
      guard let model, let binding else { return }
      let group = collab.group, live = group.live
      if let start = model.gestureStartBoard {
        next()
        gesturing = true
        gesture = model.begun
        began = start
        guard let live, !live.mine.isEmpty else { return }
        live.sendLive(board: id, items: items(start, model.board, live.mine, id), caret: caret(),
                      starts: Records.startPositions(start, ids: live.mine))
        return
      }
      let ended = gesturing
      gesturing = false
      guard ended, held != nil else {
        let before = binding.seen
        guard binding.flush(), group.space != nil else { return }
        // shown only when its push goes now, as others would see it undone when the preview lapses
        let now = group.engine.pushesNow
        Task { await group.engine.sync() }
        let b = model.board
        let ids = Set(before.cards.map(\.id) + before.lanes.map(\.id) + b.cards.map(\.id) + b.lanes.map(\.id))
        let items = Records.liveFields(from: before, to: b, ids: ids, board: id)
        // of what a gesture that ended still holds, as where its card landed
        live?.finished(board: id, items: items)
        if let live, now { live.sendEdit(board: id, items: items) }
        return
      }
      finish()
    }

    /// The model is in another gesture than at the last edit: the press that ends an edit on the Mac begins the next
    /// gesture in the same turn, and the binding tells the end a turn later. The gesture before finishes now, rather
    /// than as a part of this one, held and unpushed until its end (#704).
    private func next() {
      guard gesturing, let model, model.inGesture, model.begun != gesture else { return }
      gesturing = false
      finish()
    }

    /// The gesture that held ended: what it changed is pushed, then what it held let go.
    private func finish() {
      guard let held, let binding else { return }
      let collab = collab, group = collab.group
      if let began, let model { group.live?.finished(board: id, items: Records.liveFields(from: began, to: model.board, ids: held, board: id)) }
      collab.dropped.formUnion(held)
      self.held = nil
      guard let space = group.space else { return }
      collab.holds.finish(space, flush: { binding.flush() }, sync: { await group.engine.sync() }) { [weak group] in
        collab.dropped = []
        group?.live?.release(keeping: collab.kept)
      }
    }

    /// After a gesture ends or is cancelled. The model tells no edit when a gesture ends, as the web's does, so this is
    /// one.
    public func ended() { edited() }

    /// Others' live edits over the board. What one was seen to finish stays, as the store has it, while its merge waits
    /// for the gesture under way here to end.
    public func overlay() -> [String: LiveFields] {
      let live = collab.group.live, waiting = binding?.waiting
      var out = live?.overlay(on: id) ?? [:]
      if waiting == nil, model?.inGesture != true { watched = [:] }
      for (item, f) in out { watched[item, default: []].formUnion(f.keys) }
      guard let waiting else { return out }
      let now = Records.liveFields(from: Board(), to: waiting, ids: Set(watched.keys), board: id)
      for (item, names) in watched where live?.mine.contains(item) != true {
        let f = now[item]?.filter { names.contains($0.key) }
        if f != nil || out[item] == nil { out[item] = (f ?? ["gone": .bool(true)]).merging(out[item] ?? [:]) { $1 } }
      }
      return out
    }

    /// The board is no longer open: its model no longer counts as busy.
    public func close() { collab.sessions.removeAll { $0 === self } }
  }
}
