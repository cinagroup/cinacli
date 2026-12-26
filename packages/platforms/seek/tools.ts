import { z } from 'zod';
import { checked, count } from '../../contracts/common.js';
import type { Args, Registry } from '../../contracts/types.js';
import { CliError, invalid, mismatch } from '../../core/errors.js';
import { unknownOutcome } from '../../core/http.js';
import { jsonInput, readInput } from '../../core/io.js';
import { invoke, sizeCheck } from './mcp.js';

const ref = 'packages/workshop-mcp/src/contracts.ts';
const workspace = z.string().regex(/^[a-f0-9]{64}$/);
const commit = z.string().regex(/^[a-f0-9]{40}$/);
const path = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (s) =>
      !/[\\:\p{Cc}]/u.test(s) && s.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
  );
const target = { workspace, workpiece: count };
const cursor = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,6})$/)
  .optional();
const search = { query: z.string().trim().min(1).max(200).optional(), cursor };
const workspaceItem = z.object({ workspaceId: workspace, title: z.string(), url: z.url() });
const output = workspaceItem.extend({ workpieceId: count, type: z.literal('gadget') });
const file = z.object({ path, bytes: count });
const text = z.object({
  baseCommit: commit,
  path,
  startLine: z.int().positive(),
  endLine: z.int().positive(),
  text: z.string(),
  nextLine: z.int().positive().optional(),
});
const proposal = z.object({
  proposalId: z.uuid(),
  status: z.enum(['pending_review', 'imported', 'rejected', 'expired', 'stale']),
  changedFiles: z.array(path).max(5),
  reviewUrl: z.url(),
});
const patch = z.strictObject({
  summary: z.string().trim().min(1).max(500),
  edits: z
    .array(z.strictObject({ path, oldText: z.string().min(1), newText: z.string() }))
    .min(1)
    .max(50),
});
const ids = { workspace: 'workspaceId', workpiece: 'workpieceId' };
const preview = ['workspace', 'workpiece', 'base'];
const example = ' --workspace ' + 'a'.repeat(64) + ' --workpiece 0';
const base = ' --base ' + 'b'.repeat(40);
function safeLink(v: string, origin: string) {
  const url = new URL(v);
  if (url.origin !== origin || url.username || url.password) mismatch();
}
function same(args: Args, entry: { workspaceId: string; workpieceId?: number }) {
  if (args.workspace && args.workspace !== entry.workspaceId) mismatch();
}
export const seekTools: Registry = {
  'seek.workspaces.list': {
    zh: '列出当前连接获准的工作区',
    en: 'List authorized workspaces',
    example: 'cina seek workspaces list',
    ref,
    input: z.strictObject(search),
    output: z.array(workspaceItem),
    query: { query: 'query', cursor: 'cursor' },
    sensitive: ['query'],
    invoke,
    columns: ['workspaceId', 'title'],
    project: (body, c) => {
      const r = checked(z.object({ workspaces: z.array(workspaceItem).max(20), nextCursor: cursor }), body);
      for (const row of r.workspaces) safeLink(row.url, c.origin);
      return { data: r.workspaces, meta: { nextCursor: r.nextCursor } };
    },
  },
  'seek.outputs.find': {
    zh: '按应用标题搜索获准的工作区应用',
    en: 'Find authorized apps by title',
    example: 'cina seek outputs find --query 笔记',
    ref,
    input: z.strictObject({ ...search, workspace: workspace.optional() }),
    output: z.array(output),
    query: { workspace: 'workspaceId', query: 'query', cursor: 'cursor' },
    sensitive: ['query'],
    invoke,
    columns: ['workspaceId', 'workpieceId', 'title'],
    project: (body, c) => {
      const r = checked(
        z.object({ outputs: z.array(output).max(20), nextCursor: cursor, catchingUp: z.boolean() }),
        body,
      );
      for (const row of r.outputs) {
        same(c.args, row);
        safeLink(row.url, c.origin);
      }
      return { data: r.outputs, meta: { nextCursor: r.nextCursor, catchingUp: r.catchingUp } };
    },
  },
  'seek.files.list': {
    zh: '列出应用文本文件及基线版本',
    en: 'List app source files at the current commit',
    ref,
    example: 'cina seek files list' + example,
    input: z.strictObject({ ...target, cursor }),
    output: z.array(file),
    query: { ...ids, cursor: 'cursor' },
    invoke,
    columns: ['path', 'bytes'],
    preview: ['workspace', 'workpiece'],
    project: (body) => {
      const r = checked(
        z.object({ baseCommit: commit, files: z.array(file).max(20), nextCursor: cursor }),
        body,
      );
      return { data: r.files, meta: { baseCommit: r.baseCommit, nextCursor: r.nextCursor } };
    },
  },
  'seek.files.read': {
    zh: '按路径与基线读取指定行的源码',
    en: 'Read a bounded source range pinned to a commit',
    ref,
    example: 'cina seek files read' + example + base + ' --path README.md',
    input: z.strictObject({
      ...target,
      path,
      base: commit,
      'start-line': z.int().min(1).default(1),
      'line-count': z.int().min(1).max(1000).default(200),
    }),
    output: text.omit({ nextLine: true }),
    query: { ...ids, path: 'path', base: 'baseCommit', 'start-line': 'startLine', 'line-count': 'lineCount' },
    invoke,
    preview,
    sensitive: ['path'],
    project: (body, c) => {
      const { nextLine, ...data } = checked(text, body);
      if (data.baseCommit !== c.args.base) throw new CliError('STALE_BASE', '文件基线已变更，请重新列出文件');
      if (
        data.path !== c.args.path ||
        data.startLine !== c.args['start-line'] ||
        data.endLine < data.startLine ||
        data.endLine - data.startLine >= Number(c.args['line-count']) ||
        (nextLine !== undefined && nextLine !== data.endLine + 1) ||
        Buffer.byteLength(data.text) > 32768 ||
        data.text.includes('\0')
      )
        mismatch();
      return { data, meta: { baseCommit: data.baseCommit, nextLine } };
    },
  },
  'seek.proposals.get': {
    zh: '查询同一工作区授权连接提交的提案',
    en: 'Inspect a proposal on the original connection',
    ref,
    example: 'cina seek proposals get 8f707b9a-ac73-484d-91ea-913eead29b90' + example,
    input: z.strictObject({ ...target, 'proposal-id': z.uuid() }),
    output: proposal,
    positions: ['proposal-id'],
    query: { ...ids, 'proposal-id': 'proposalId' },
    invoke,
    preview: ['proposal-id', 'workspace', 'workpiece'],
    project: (body, c) => {
      const data = checked(proposal, body);
      if (data.proposalId !== c.args['proposal-id']) mismatch();
      safeLink(data.reviewUrl, c.origin);
      return { data, meta: { draftOnly: true } };
    },
  },
  'seek.proposals.create': {
    zh: '提交现有文本文件的精确替换提案，等待站内审阅',
    en: 'Propose exact edits for human review',
    ref,
    example:
      'cina seek proposals create' +
      example +
      base +
      ' --request-id 8f707b9a-ac73-484d-91ea-913eead29b90 --file edits.json --profile sandbox --dry-run',
    input: z.strictObject({ ...target, base: commit, 'request-id': z.uuid(), file: z.string().min(1) }),
    output: proposal,
    manual: true,
    preview: [...preview, 'request-id'],
    sensitive: ['file'],
    fileSchema: patch,
    prepare: async (c) => {
      const parsed = patch.safeParse(jsonInput(await readInput(String(c.args.file), 128 * 1024)));
      if (!parsed.success) invalid('请检查提案摘要、路径和替换内容');
      const { edits } = parsed.data;
      const files = new Set(edits.map((e) => e.path));
      if (
        files.size > 5 ||
        edits.some((e) => e.oldText.includes('\0') || e.newText.includes('\0') || e.oldText === e.newText) ||
        new Set(edits.map((e) => JSON.stringify([e.path, e.oldText]))).size !== edits.length
      )
        invalid('提案最多 5 个文件，替换内容必须有效且唯一');
      const args = {
        ...parsed.data,
        workspaceId: c.args.workspace,
        workpieceId: c.args.workpiece,
        baseCommit: c.args.base,
        requestId: c.args['request-id'],
      };
      c.payload = args;
      c.summary = { files: files.size, edits: edits.length };
      sizeCheck('propose_gadget_change', args);
    },
    execute: async (c) => {
      const r = await invoke(c, c.payload as Record<string, unknown>);
      const parsed = proposal.safeParse(r);
      if (!parsed.success) throw unknownOutcome();
      safeLink(parsed.data.reviewUrl, c.origin);
      return { data: parsed.data, meta: { draftOnly: true } };
    },
  },
};
