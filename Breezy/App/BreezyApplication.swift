import AppKit

/// Hands on each event taken from the queue. NSScrollView takes a pinch's later events itself, which skips local
/// monitors, sendEvent and its overrides: the end of 7 of 8 fast pinches reached none of them, and each was taken here.
final class BreezyApplication: NSApplication {
  static let wheelLog: UnsafeMutablePointer<FILE>? = ProcessInfo.processInfo.environment["BREEZY_WHEELLOG"].flatMap { fopen($0, "w") }
  private var observers: [ObjectIdentifier: (NSEvent) -> Void] = [:]

  func observeDequeued(by owner: AnyObject, _ f: @escaping (NSEvent) -> Void) { observers[ObjectIdentifier(owner)] = f }
  func stopObserving(by owner: AnyObject) { observers[ObjectIdentifier(owner)] = nil }

  override func nextEvent(matching mask: NSEvent.EventTypeMask, until date: Date?, inMode mode: RunLoop.Mode, dequeue: Bool) -> NSEvent? {
    let e = super.nextEvent(matching: mask, until: date, inMode: mode, dequeue: dequeue)
    if dequeue, let e { observers.values.forEach { $0(e) } }
    // MEASURING ONLY (wide-slow): each scroll event as it is taken from the queue
    if dequeue, let e, e.type == .scrollWheel, let log = Self.wheelLog {
      fputs(String(format: "%.3f %.3f %.1f %.1f %d %d\n", ProcessInfo.processInfo.systemUptime * 1000, e.timestamp * 1000, e.scrollingDeltaX, e.scrollingDeltaY, e.phase.rawValue, e.momentumPhase.rawValue), log)
    }
    return e
  }
}
