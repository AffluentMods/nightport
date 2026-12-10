// Tool servers people often add, offered on Settings, Tool servers under "Ready to add". Each is
// the setup text its maker's own page gives, so "Set up" opens the dialog with it already pasted.
// Nightport doesn't ship or run any of them until I add one: the command runs on my PC, from the
// maker's package. Checked against each maker's page on the date below; the dialog says so.

export interface ToolServerExample {
  /** The name it's saved under. */
  name: string;
  title: string;
  /** What it does and what it needs, in a sentence or two. */
  blurb: string;
  /** The maker's own setup page. */
  setupUrl: string;
  /** Where that page is, in words, for the link. */
  setupSite: string;
  /** What has to be on this PC for its command to start. */
  needs: string;
  /** The setup text from the maker's page; a key is left as a placeholder to fill in. */
  setupText: string;
  /** When its key doesn't go in Nightport: where it goes instead, said in the key step. */
  keyElsewhere?: string;
}

export const EXAMPLES_CHECKED = '10 December 2026';

export const TOOL_SERVER_EXAMPLES: ToolServerExample[] = [
  {
    name: 'meshy',
    title: 'Meshy',
    blurb:
      'Make 3D models and textures from a sentence or a picture. Needs a Meshy account and its API key; it uses your Meshy credits.',
    setupUrl: 'https://docs.meshy.ai/en/api/local-mcp',
    setupSite: 'docs.meshy.ai',
    needs: 'Node.js (for npx)',
    setupText: JSON.stringify(
      {
        mcpServers: {
          meshy: {
            command: 'npx',
            args: ['-y', '@meshy-ai/meshy-mcp-server'],
            env: { MESHY_API_KEY: '<your Meshy API key>' },
          },
        },
      },
      null,
      2,
    ),
  },
  {
    name: 'tripo',
    title: 'Tripo3D',
    blurb:
      "Make 3D models from a sentence, inside Blender. Tripo's own server is early: it works through Blender with the Tripo add-on, where your Tripo key goes.",
    setupUrl: 'https://github.com/VAST-AI-Research/tripo-mcp',
    setupSite: 'github.com/VAST-AI-Research/tripo-mcp',
    needs: 'uv (for uvx), and Blender with the Tripo add-on running',
    keyElsewhere:
      "Tripo3D's key doesn't go here. It goes in Blender, in the Tripo add-on's own settings; this server talks to that add-on.",
    setupText: JSON.stringify({ mcpServers: { tripo: { command: 'uvx', args: ['tripo-mcp'] } } }, null, 2),
  },
];
