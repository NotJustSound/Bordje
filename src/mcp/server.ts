import { version } from '../../package.json';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import {
  aiEditInputSchema,
  aiEditGuidance,
  readBoardInputSchema,
  readBoardSectionInputSchema,
  inspectPlacementInputSchema,
} from '../board/ai/ai-edits';
import { record } from '../board/model';
import { contextGuidance } from '../board/ai/context';
import { BoardConnection } from './connection';
import { toolFailure } from '../board/ai/errors';
import { viewBoardInputSchema } from '../board/ai/inspection';
import { createEmptyBoardInputSchema } from '../board/ai/board-creation';
import {
  readLegendInputSchema,
  replaceLegendInputSchema,
} from '../board/legend/edits';

const relationshipLabelGuidance =
  'Leave labels empty when endpoints and arrows convey the relationship; use short labels only for additional meaning, without repeating endpoint names. Preserve existing labels unless the request changes them.';

export function createMcpServer(connection: BoardConnection): McpServer {
  const server = new McpServer(
    { name: 'bordje', version },
    {
      instructions: [
        aiEditGuidance,
        relationshipLabelGuidance,
        contextGuidance,
      ].join('\n\n'),
    },
  );
  const tools = [
    {
      name: 'create_empty_board',
      description:
        'Create and open an empty board at location/name.bordje.json in the configured workspace; creates missing directories, never overwrites files. Returns path, boardHandle and revisions. location is a directory (. for root). When multiple windows share this workspace, pass windowId from list_boards. Read the new board before apply_edits.',
      schema: createEmptyBoardInputSchema,
    },
    {
      name: 'read_legend',
      description:
        'Read the complete current unsaved Legend catalog, including unused types and unknown fields, with board and Legend revisions. Separate groupTypes metadata includes each group type’s styling, default size and starting template composition; replace_legend preserves group-template definitions.',
      schema: readLegendInputSchema,
    },
    {
      name: 'replace_legend',
      description:
        'Replace the complete Legend catalog JSON in one native Undo step using both read_legend revisions. Include unchanged entries/unknown fields. Omitted types detach existing instances, preserving their appearance and geometry. Renames changing IDs use renames:[{from:oldId,to:newId}]; nested board and captured-template references update atomically. New IDs equal trimmed names. Group-template definitions remain unchanged. Returns compact counts and revisions; reread before subsequent board edits.',
      schema: replaceLegendInputSchema,
    },
    {
      name: 'list_boards',
      description:
        'List open Bordje canvases and connected window IDs in the configured workspace. Choose an explicit boardHandle; never guess between boards. Empty windows are included for create_empty_board.',
      schema: z.strictObject({}),
    },
    {
      name: 'read_board',
      description:
        'Read the current unsaved board, selection and revisions: compact semantic context, absolute positions, Legend default sizes with per-object dimension overrides, exceptional connector sides and observed hugging sequences. Use inspect_placement for targeted clearance checks.',
      schema: readBoardInputSchema,
    },
    {
      name: 'read_board_section',
      description:
        'Read a focused section using up to 20 object or relationship IDs, or the current canvas selection when ids is omitted. Includes selected frames and direct relationships with outside endpoints. For n/e aliases supply revision and legendRevision from the most recent read that issued them; these may be older than the current board. Returns fresh revisions and aliases. Read the full board if broader context is needed.',
      schema: readBoardSectionInputSchema,
    },
    {
      name: 'apply_edits',
      description:
        'Apply one coherent structured edit batch with both read revisions. File links are supported only when requested by the user; they reference existing workspace files without modifying their contents. Returns a compact receipt and created ID mappings; full before/after details stay in the canvas. Read again before using aliases for another edit.',
      schema: aiEditInputSchema,
    },
    {
      name: 'inspect_placement',
      description:
        'Read exact bounds, local spacing, connector sides and adjacent-slot blockers for one to twenty objects. Supply proposed dimensions when known. Empty space may contain routes; hints do not reserve space or guarantee a clear route.',
      schema: inspectPlacementInputSchema,
    },
    {
      name: 'view_board',
      description:
        'Optional visual inspection of a specified board-space bounds rectangle. Returns a cropped PNG at the smallest conservative readable scale, with bounded pixels and bytes. Use only when tangled connections need visual judgment or the user request requires visual feedback; never call by default after edits. Oversized regions require a smaller crop; do not automatically tile the board. The canvas must be visible. Read first and supply both revisions.',
      schema: viewBoardInputSchema,
    },
  ];
  for (const tool of tools)
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.schema,
        annotations: {
          readOnlyHint: ![
            'apply_edits',
            'create_empty_board',
            'replace_legend',
          ].includes(tool.name),
          destructiveHint: ['apply_edits', 'replace_legend'].includes(
            tool.name,
          ),
          openWorldHint: false,
        },
      },
      async (args) => {
        try {
          const result = await connection.call(tool.name, args);
          if (
            tool.name === 'view_board' &&
            record(result) &&
            typeof result.data === 'string'
          ) {
            const { data, ...metadata } = result;
            return {
              content: [
                { type: 'text' as const, text: JSON.stringify(metadata) },
                { type: 'image' as const, mimeType: 'image/png', data },
              ],
            };
          }
          let text = JSON.stringify(result);
          if (
            (tool.name === 'read_board' ||
              tool.name === 'read_board_section') &&
            record(result) &&
            typeof result.board === 'string'
          ) {
            const { board, ...envelope } = result;
            text = `${JSON.stringify(envelope)}\n${board}`;
          }
          return {
            content: [
              {
                type: 'text' as const,
                text,
              },
            ],
          };
        } catch (error) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify(toolFailure(error)),
              },
            ],
          };
        }
      },
    );
  return server;
}
export async function main(args = process.argv.slice(2)): Promise<void> {
  const registry = args.indexOf('--registry'),
    workspace = args.indexOf('--workspace');
  if (
    registry < 0 ||
    workspace < 0 ||
    !args[registry + 1] ||
    !args[workspace + 1]
  )
    throw new Error(
      'Usage: bordje-mcp --registry <private directory> --workspace <workspace root>',
    );
  const server = createMcpServer(
    new BoardConnection(args[registry + 1], args[workspace + 1]),
  );
  await server.connect(new StdioServerTransport());
}
