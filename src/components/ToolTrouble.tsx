// A tool that did not start: a plain sentence, and what the computer said under a fold.
import type { McpProbeResult } from '../../electron/shared/mcp';
import { toolTrouble } from '../settings/tool-trouble';
import { Fold } from '../ui/Fold';

export function ToolTrouble({
  result,
  url,
  testId,
}: {
  result: McpProbeResult;
  /** Its address, when it isn't a program on this computer. */
  url?: string | null;
  testId: string;
}) {
  return (
    <div className="tool-trouble" data-testid={testId}>
      <p role="alert">{toolTrouble(result, url)}</p>
      {result.error && (
        <Fold summary="What the computer said">
          <pre className="mcp-error">{result.error}</pre>
        </Fold>
      )}
    </div>
  );
}
