import type { SigilName } from "@fungi.computer/sigils";
import storyboardSave from "../../templates/storyboard-save.json";

/** The bundled template that uses all four; it names each App's id. */
const { prints, bonsai, shed, inkcap } = storyboardSave.definition.apps;

/**
 * Presentation for the Apps Trellis workflows use, independent of whether the
 * current Team has installed or granted them yet.
 */
export const appMarks = new Map<string, { name: string; icon: SigilName }>([
  [prints.appId, { name: "Prints", icon: "prints" }],
  [bonsai.appId, { name: "Bonsai", icon: "bonsai" }],
  [shed.appId, { name: "Shed", icon: "computer" }],
  [inkcap.appId, { name: "Inkcap", icon: "inkcap" }],
]);
