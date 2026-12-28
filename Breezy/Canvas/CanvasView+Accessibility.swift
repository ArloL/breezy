import AppKit
import BreezyKit

/// Cards and lanes as accessibility elements: for VoiceOver, and for the UI tests, which find
/// them by identifier (`card`, `lane`), label (the title line, after its tag's word, as in "New, ") and value (`front` or `back`); and the text being edited.
extension CanvasView {
  override func isAccessibilityElement() -> Bool { false }
  override func accessibilityRole() -> NSAccessibility.Role? { .group }
  override func accessibilityLabel() -> String? { "Board" }

  override func accessibilityChildren() -> [Any]? {
    accessibilityElements = board.lanes.map { element("lane", label: $0.title, value: nil, frame: doc($0.rect)) }
      + board.cards.map { c in
        element("card", label: (tags[c.id].map { "\($0), " } ?? "") + c.text.prefix { $0 != "\n" }, value: c.id == turned ? "back" : "front", frame: doc(drawnRect(c)))
      }
    return accessibilityElements + [editing?.view, renaming?.field].compactMap { $0 }
  }

  private func element(_ id: String, label: String, value: String?, frame: NSRect) -> NSAccessibilityElement {
    let e = NSAccessibilityElement()
    e.setAccessibilityParent(self)
    e.setAccessibilityRole(.group)
    e.setAccessibilityIdentifier(id)
    e.setAccessibilityLabel(label)
    e.setAccessibilityValue(value)
    // parent-space frames ignore that the canvas is flipped
    e.setAccessibilityFrame(NSAccessibility.screenRect(fromView: self, rect: frame))
    return e
  }
}
