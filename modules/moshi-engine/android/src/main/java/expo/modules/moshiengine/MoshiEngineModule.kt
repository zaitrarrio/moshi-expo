package expo.modules.moshiengine

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Rust engine bridge (moshi-mimi + moshi-core via JNI/C ABI).
 * The Rust .so is NOT linked yet: getInfo reports available=false
 * honestly. See ../README.md + ../scripts/build-rust.sh.
 */
class MoshiEngineModule : Module() {
  private val rustLinked = false

  override fun definition() = ModuleDefinition {
    Name("MoshiEngine")

    Function("getInfo") {
      mapOf(
        "available" to rustLinked,
        "reason" to if (rustLinked) "rust engine linked"
        else "Rust moshi-mimi/moshi-core library not built/linked yet — see modules/moshi-engine/README.md",
        "codecReal" to rustLinked,
        "version" to "scaffold-0.1.0",
      )
    }

    AsyncFunction("loadMimi") { _: String, promise: Promise ->
      promise.reject("ERR_ENGINE_UNAVAILABLE", "Rust engine not linked yet", null)
    }

    Function("pushFrame") { _: String, _: String, _: Double, _: Int ->
      throw IllegalStateException("Rust engine not linked yet")
    }

    Function("reset") {}
  }
}
