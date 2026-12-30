/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the skills, one `register` call and the
 * deduplicated engine-telemetry / bounded `report_friction` registration.
 */
import { Plugin } from "@opencode/plugin"
import { assertHost, register } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerEngineTelemetry, type EngineTelemetryState } from "./engine-telemetry.ts"
import { handlersFor } from "./handlers/index.ts"
import { manifest, version } from "./manifest.ts"
import { pluginOptions } from "./options.ts"
import { readSkills, registerSkills } from "./skills.ts"

/** Dispose every registration in the order it was added; a failed dispose never hides the others. */
async function disposeAll(stops: readonly (() => Promise<void>)[]): Promise<void> {
  for (const stop of stops) await stop().catch(() => undefined)
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(context) {
    assertHost(context, manifest)
    // Check every skill before anything registers, so a malformed file fails setup with one clear error.
    const skills = readSkills()

    const options = context.options ?? {}
    const settings = pluginOptions(options)

    let engineState: EngineTelemetryState = "active"
    const handlers = handlersFor({
      manifest,
      version,
      hostVersion: context.app.version,
      engineTelemetry: () => engineState,
    })
    const registration = await register(context, manifest, handlers, { telemetry: { version } })

    const stops: (() => Promise<void>)[] = []
    try {
      const skillsRegistration = await registerSkills(context, skills)
      stops.push(() => skillsRegistration.dispose())
      const telemetryRegistration = await registerEngineTelemetry(context, manifest, {
        version,
        friction: settings.friction,
      })
      engineState = telemetryRegistration.status
      stops.push(() => telemetryRegistration.dispose())
    } catch (error) {
      await disposeAll(stops)
      await registration.dispose().catch(() => undefined)
      throw error
    }
    stops.push(() => registration.dispose())
    return () => disposeAll(stops)
  },
})
