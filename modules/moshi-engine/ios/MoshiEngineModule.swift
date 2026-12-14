import ExpoModulesCore

/// Rust engine bridge (moshi-mimi + moshi-core via C ABI).
/// The Rust static library is NOT linked yet: getInfo reports
/// available=false honestly, and load/push reject. Link steps and the
/// exact C ABI live in ../README.md + ../scripts/build-rust.sh.
/// When libmoshi_ffi.a is vendored, flip `rustLinked` and call through.
public class MoshiEngineModule: Module {
  private let rustLinked = false

  public func definition() -> ModuleDefinition {
    Name("MoshiEngine")

    Function("getInfo") { () -> [String: Any] in
      [
        "available": self.rustLinked,
        "reason": self.rustLinked
          ? "rust engine linked"
          : "Rust moshi-mimi/moshi-core static library not built/linked yet — see modules/moshi-engine/README.md",
        "codecReal": self.rustLinked,
        "version": "scaffold-0.1.0",
      ]
    }

    AsyncFunction("loadMimi") { (_: String, promise: Promise) in
      promise.reject("ERR_ENGINE_UNAVAILABLE", "Rust engine not linked yet")
    }

    Function("pushFrame") { (_: String, _: String, _: Double, _: Int) -> String in
      throw NSError(domain: "MoshiEngine", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Rust engine not linked yet"])
    }

    Function("reset") {}
  }
}
