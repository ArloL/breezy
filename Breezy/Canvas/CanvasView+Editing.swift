import AppKit
import BreezyKit

struct CardEditing {
  var id: String
  var back: Bool
  var view: EditorTextView
  var name: String
  let undo = TypingUndo()
}

final class TypingUndo: UndoManager {
  /// How many stretches of typing there are to take back, which `undoCount` doesn't say while one is made or undone.
  private(set) var depth = 0

  override func beginUndoGrouping() {
    if groupingLevel == 0 { depth = undoCount + (isUndoing ? -1 : 1) }
    super.beginUndoGrouping()
  }
}

/// Takes ⌘Z and ⇧⌘Z itself: a field's own undo, once it has no typing left, goes on to the board's in mid-gesture.
final class LaneNameField: NSTextField, NSMenuItemValidation {
  var name: String {
    let t = stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    return t.isEmpty ? "Lane" : t
  }

  @objc func undo(_ sender: Any?) { (delegate as? CanvasView)?.undoRename() }
  @objc func redo(_ sender: Any?) { (delegate as? CanvasView)?.redoRename() }
  func validateMenuItem(_ item: NSMenuItem) -> Bool { true }
}

extension CanvasView {
  func doubleClick(at p: NSPoint) {
    if let c = card(at: p) { return beginEdit(c.id) }
    if let l = lane(at: p) {
      if p.y < l.y + Metrics.laneHeader { return beginRename(l.id) }
      if p.x > l.x + l.w - 20 && p.y > l.y + l.h - 20 { return }
    }
    model.begin()
    var id = ""
    model.beside = Beside(shown, over: board) { overlayHeights[$0] ?? height($0) }
    model.update { id = $0.placeCard(x: Double(p.x), y: Double(p.y), heightOf: height, beside: model.beside) }
    selection = [id]
    beginEdit(id, name: "New Card")
  }

  /// Where the editor's text goes: where the card's bitmap draws it.
  func editorFrame(_ c: Card, back: Bool) -> NSRect {
    // a text view sets its lines 1 pt lower than the card's string drawing; text must not jump
    let r = (planted("editor-shift") ? doc(drawnRect(c)) : pixelAligned(doc(drawnRect(c)))).offsetBy(dx: 0, dy: -1)
    guard back else { return r.insetBy(dx: Typo.padX, dy: Typo.padY) }
    let pad = Typo.backPad, heading = TextMetrics.headingHeight(c)
    return NSRect(x: r.minX + pad, y: r.minY + pad + heading, width: r.width - 2 * pad, height: r.height - 2 * pad - heading)
  }

  /// Edits the side of card `id` facing up; the session is one undo step named `name`.
  func beginEdit(_ id: String, name: String = "Edit Card") {
    guard let c = board.card(id), presence.taken[id] == nil else { return }
    model.beginTyping()
    hold?([id])
    let back = turned == id
    // TextKit 1: lighter per keystroke than TextKit 2, and it breaks lines as TextMetrics measures
    let tv = EditorTextView(usingTextLayoutManager: false)
    tv.isRichText = false
    tv.drawsBackground = false
    tv.textContainerInset = .zero
    tv.textContainer?.lineFragmentPadding = 0
    tv.isVerticallyResizable = false
    tv.allowsUndo = true
    tv.insertionPointColor = Theme.accent
    tv.string = back ? (c.notes ?? "") : c.text
    if back {
      tv.textStorage?.setAttributes(Typo.notesAttrs, range: NSRange(location: 0, length: (tv.string as NSString).length))
      tv.typingAttributes = Typo.notesAttrs
    } else {
      Typo.styleFront(tv.textStorage!)
      tv.typingAttributes = c.text.contains("\n") ? Typo.bodyAttrs : Typo.titleAttrs
    }
    tv.setAccessibilityLabel(back ? "Notes" : "Card")
    tv.delegate = self
    tv.onFinish = { [weak self] in
      guard let self else { return }
      endEditing()
      window?.makeFirstResponder(self)
    }
    tv.onTab = { [weak self] in self?.switchSide() }
    addSubview(tv, positioned: .below, relativeTo: marquee)
    // after the options above: while resizable, a text view shrinks to fit its empty text
    tv.place(editorFrame(c, back: back))
    editing = CardEditing(id: id, back: back, view: tv, name: name)
    core.flight.note(.transition, "edit", ["id": .string(id), "back": .bool(back)])
    layoutCards()
    window?.makeFirstResponder(tv)
    tv.setSelectedRange(NSRange(location: (tv.string as NSString).length, length: 0))
    revealEditing()
  }

  /// Scrolls the card being edited into sight, 16 pt in from the edges, then its caret: of a card taller than the view,
  /// only the caret's line.
  func revealEditing() {
    guard let e = editing, let c = board.card(e.id) else { return }
    let v = visibleRect
    var r = doc(drawnRect(c)).insetBy(dx: -16, dy: -16)
    let tall = r.height > v.height
    let box = { (r: NSRect) in Rect(x: r.minX, y: r.minY, w: r.width, h: r.height).box }
    let decided = "\(tall) \(e.id) \(e.back) \(v.size)"
    if decided != revealed {
      revealed = decided
      core.flight.note(.decision, "reveal", ["path": .string(tall ? "caret" : "card"), "why": .string(tall ? "too tall" : "fits"), "visible": box(v), "card": box(r)])
    }
    if tall { (r.origin.y, r.size.height) = (v.minY, v.height) }
    r.size.width = min(r.width, v.width)
    scrollToVisible(r)
    e.view.scrollRangeToVisible(e.view.selectedRange())
  }

  /// Typing undoes within the session; the session itself is one step on the board's history.
  func undoManager(for view: NSTextView) -> UndoManager? { editing?.undo }

  func textDidChange(_ notification: Notification) {
    guard let e = editing else { return }
    let text = e.view.string
    if e.back {
      model.update { $0.setNotes(e.id, text) }
    } else {
      // restyling invalidates the editor's layout, so only after a line break moved
      if !e.view.hasMarkedText(), !Typo.isStyledFront(e.view.textStorage!) {
        let sel = e.view.selectedRanges
        Typo.styleFront(e.view.textStorage!)
        e.view.selectedRanges = sel
        let titleEnd = (text as NSString).range(of: "\n").location
        e.view.typingAttributes = e.view.selectedRange().location <= titleEnd ? Typo.titleAttrs : Typo.bodyAttrs
      }
      if let c = board.card(e.id) { heights[e.id] = Double(TextMetrics.frontHeight(text, width: CGFloat(c.w))) }
      model.type(e.id, text, depth: e.undo.depth, stepped: e.undo.isUndoing || e.undo.isRedoing, heightOf: height)
    }
    if let c = board.card(e.id) { e.view.place(editorFrame(c, back: e.back)) }
    revealEditing()
  }

  func textDidEndEditing(_ notification: Notification) {
    if (notification.object as AnyObject?) === editing?.view { endEditing() }
  }

  /// Ends the card edit or lane rename in progress, if any.
  func endEditing() {
    if core.refused != nil {
      core.endRefusal()
      showPresence()
    }
    if let r = renaming {
      renaming = nil
      r.field.removeFromSuperview()
      laneViews[r.id]?.renaming = false
      model.update { $0.setLaneTitle(r.id, r.field.name) }
      // a lane made in this gesture is named in its step
      model.end(model.gestureStartBoard?.lane(r.id) == nil ? "New Lane" : "Rename Lane")
    }
    guard let e = editing else { return }
    editing = nil
    core.flight.note(.transition, "edit end", ["id": .string(e.id), "back": .bool(e.back)])
    e.view.removeFromSuperview()
    model.endTyping(e.id, e.name, heightOf: height)
    layoutCards()
  }

  /// Tab: turns the card over and goes on editing the other side, in the same undo step.
  func switchSide() {
    guard let e = editing else { return }
    editing = nil
    e.view.removeFromSuperview()
    turn(e.back ? nil : e.id)
    beginEdit(e.id, name: e.name)
  }

  /// Ends the card edit or lane rename in progress, putting the board back as it began, or as `to`, as someone else has
  /// the card. The keys the card's person goes on typing go nowhere until a click.
  func cancelEditing(to: Board? = nil) {
    if let r = renaming {
      renaming = nil
      r.field.removeFromSuperview()
      laneViews[r.id]?.renaming = false
    }
    if let e = editing {
      editing = nil
      core.flight.note(.transition, "edit cancel", ["id": .string(e.id)])
      e.view.removeFromSuperview()
    }
    model.cancel(to: to)
    window?.makeFirstResponder(to == nil ? self : nil)
    layoutCards()
  }

  /// Someone else got there first with `ids`: the drag or rename under way on any of them goes back as it began.
  func refused(_ ids: Set<String>) {
    guard let d = drag, d.kind != .marquee else {
      if drag == nil, let id = renaming?.id, ids.contains(id) { cancelEditing() }
      return
    }
    guard core.refused(ids) else { return }
    dragPoint = nil
    stopEdgeScroll()
    marquee.isHidden = true
    placeLanes()
    layoutCards()
  }

  /// Where the caret is in the card being edited, for others to draw.
  func caret() -> Caret? {
    editing.map { Caret(id: $0.id, back: $0.back, at: $0.view.selectedRange().location) }
  }

  func beginRename(_ id: String) {
    guard let v = laneViews[id], let l = board.lane(id), presence.taken[id] == nil else { return }
    model.begin()
    hold?([id])
    let f = LaneNameField(frame: LaneView.headerTextRect(width: v.bounds.width))
    f.stringValue = l.title
    f.font = Typo.laneFont
    f.textColor = Theme.ink
    f.isBordered = false
    f.drawsBackground = false
    f.focusRingType = .none
    f.setAccessibilityLabel("Lane title")
    f.delegate = self
    v.renaming = true
    v.addSubview(f)
    renaming = (id, f)
    window?.makeFirstResponder(f)
  }

  /// Esc ends a rename as it ends a card's edit; a text field by itself does nothing.
  func control(_ control: NSControl, textView: NSTextView, doCommandBy command: Selector) -> Bool {
    guard renaming != nil, command == #selector(cancelOperation(_:)) else { return false }
    endEditing()
    window?.makeFirstResponder(self)
    return true
  }

  /// ⌘Z ends a rename and takes back what it changed; when that is nothing, it is spent on the rename, not on an earlier
  /// step.
  func undoRename() {
    guard let r = renaming else { return }
    if r.field.name == model.gestureStartBoard?.lane(r.id)?.title { return cancelEditing() }
    endEditing()
    window?.makeFirstResponder(self)
    model.undoManager.undo()
  }

  func redoRename() {
    endEditing()
    window?.makeFirstResponder(self)
    model.undoManager.redo()
  }

  func controlTextDidEndEditing(_ obj: Notification) {
    guard renaming != nil else { return }
    endEditing()
    window?.makeFirstResponder(self)
  }
}
