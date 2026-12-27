import AppKit

/// The card editor: Esc or ⌘↩ finishes, Tab turns the card over and goes on editing.
final class EditorTextView: NSTextView {
  var onFinish: (() -> Void)?
  var onTab: (() -> Void)?
  private var textOffset = NSPoint.zero

  /// What its person ticks in the Edit or the context menu, for the next card's editor too: each edit has a new one.
  static let checkingKey = "BreezyCheckSpelling", correctingKey = "BreezyCorrectSpelling"
  private static let choices: [(key: String, on: ReferenceWritableKeyPath<EditorTextView, Bool>)] = [
    (checkingKey, \.isContinuousSpellCheckingEnabled), (correctingKey, \.isAutomaticSpellingCorrectionEnabled),
    ("BreezyCheckGrammar", \.isGrammarCheckingEnabled), ("BreezySmartCopyPaste", \.smartInsertDeleteEnabled),
    ("BreezySmartQuotes", \.isAutomaticQuoteSubstitutionEnabled), ("BreezySmartDashes", \.isAutomaticDashSubstitutionEnabled),
    ("BreezySmartLinks", \.isAutomaticLinkDetectionEnabled), ("BreezyDataDetectors", \.isAutomaticDataDetectionEnabled),
    ("BreezyTextReplacement", \.isAutomaticTextReplacementEnabled),
  ]
  private var was: [Bool] = []

  /// Marks misspellings unless told not to. Corrects and capitalises only once chosen, whatever the Mac is set to:
  /// short notes turn into other words. AppKit corrects only where it marks. The rest follows the Mac until ticked.
  func spell() {
    let d = UserDefaults.standard
    isContinuousSpellCheckingEnabled = true
    isAutomaticSpellingCorrectionEnabled = false
    for c in Self.choices { if let on = d.object(forKey: c.key) as? Bool { self[keyPath: c.on] = on } }
    was = Self.choices.map { self[keyPath: $0.on] }
  }

  /// Keeps what has changed since. Also asked as the edit ends, for what AppKit's panels tick.
  private func keep() {
    for (i, c) in Self.choices.enumerated() where i < was.count && self[keyPath: c.on] != was[i] {
      was[i].toggle()
      UserDefaults.standard.set(was[i], forKey: c.key)
    }
  }

  override func viewWillMove(toSuperview view: NSView?) {
    if view == nil { keep() }
    super.viewWillMove(toSuperview: view)
  }

  override func toggleContinuousSpellChecking(_ sender: Any?) { super.toggleContinuousSpellChecking(sender); keep() }
  override func toggleAutomaticSpellingCorrection(_ sender: Any?) { super.toggleAutomaticSpellingCorrection(sender); keep() }
  override func toggleGrammarChecking(_ sender: Any?) { super.toggleGrammarChecking(sender); keep() }
  override func toggleSmartInsertDelete(_ sender: Any?) { super.toggleSmartInsertDelete(sender); keep() }
  override func toggleAutomaticQuoteSubstitution(_ sender: Any?) { super.toggleAutomaticQuoteSubstitution(sender); keep() }
  override func toggleAutomaticDashSubstitution(_ sender: Any?) { super.toggleAutomaticDashSubstitution(sender); keep() }
  override func toggleAutomaticLinkDetection(_ sender: Any?) { super.toggleAutomaticLinkDetection(sender); keep() }
  override func toggleAutomaticDataDetection(_ sender: Any?) { super.toggleAutomaticDataDetection(sender); keep() }
  override func toggleAutomaticTextReplacement(_ sender: Any?) { super.toggleAutomaticTextReplacement(sender); keep() }

  /// AppKit scrolls to the caret by itself, before the canvas does: for the writing too.
  override func scrollRangeToVisible(_ range: NSRange) {
    guard let canvas = superview as? CanvasView else { return super.scrollRangeToVisible(range) }
    canvas.wayBack.within { super.scrollRangeToVisible(range) }
  }

  override func scrollToVisible(_ rect: NSRect) -> Bool {
    guard let canvas = superview as? CanvasView else { return super.scrollToVisible(rect) }
    return canvas.wayBack.within { super.scrollToVisible(rect) }
  }

  override var textContainerOrigin: NSPoint { textOffset }

  /// Lays the text out in `rect` of the superview. AppKit moves a view's frame out to whole pixels,
  /// so the text is offset back into place, where the card's bitmap draws it.
  func place(_ rect: NSRect) {
    guard let s = superview, let container = textContainer else { return }
    let f = s.backingAlignedRect(rect, options: .alignAllEdgesOutward)
    let offset = NSPoint(x: rect.minX - f.minX, y: rect.minY - f.minY)
    if offset != textOffset {
      textOffset = offset
      needsDisplay = true
    }
    container.widthTracksTextView = false
    if container.size.width != rect.width { container.size = NSSize(width: rect.width, height: container.size.height) }
    frame = f
  }

  /// The line the caret, or the selection's end, is on, in the view's coordinates.
  var caretLine: NSRect {
    guard let lm = layoutManager, let container = textContainer else { return .zero }
    lm.ensureLayout(for: container)
    let at = NSMaxRange(selectedRange()), length = (string as NSString).length
    // an empty last line has no glyph of its own
    var line = lm.extraLineFragmentRect
    if at < length || line.isEmpty {
      line = lm.lineFragmentRect(forGlyphAt: lm.glyphIndexForCharacter(at: max(0, min(at, length - 1))), effectiveRange: nil)
    }
    return line.offsetBy(dx: textContainerOrigin.x, dy: textContainerOrigin.y)
  }

  /// Pasted or dropped lines end in \n: Swift takes \r\n for one character that is not it, so a title would run on.
  override func readSelection(from pb: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
    // AppKit still asks for a string by its old name
    guard [.string, NSPasteboard.PasteboardType("NSStringPboardType")].contains(type),
      let s = pb.string(forType: .string), s.utf8.contains(13)
    else { return super.readSelection(from: pb, type: type) }
    insertText(s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n"), replacementRange: selectedRange())
    return true
  }

  override func keyDown(with event: NSEvent) {
    let mods = event.modifierFlags.intersection([.command, .option, .control, .shift])
    if event.keyCode == 53 || (event.keyCode == 36 && mods == .command) {
      onFinish?()
    } else if event.keyCode == 48 && mods.isEmpty {
      onTab?()
    } else {
      super.keyDown(with: event)
    }
  }
}
