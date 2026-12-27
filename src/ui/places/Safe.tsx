/** What's safe where: under the list of places, and where the first ones of a map are written or pasted. */
import { Icon } from "../Icon";

export function Safe() {
  return (
    <p className="pl-safe">
      <Icon name="lock" size={14} />
      <span>What's written in a place reaches every player's browser with the map, though only what you share is shown to them. Real secrets belong on a page of GM Vault, the extension for your own notes: loaded here, its pages stay in this browser.</span>
    </p>
  );
}
