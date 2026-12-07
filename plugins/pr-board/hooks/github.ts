import type { Pr, PrAction, PrActivity } from '../types'

// The only commands the mod runs, all with a fixed argv: the reads below, and
// the three writes of ACTION_QUERIES. The one value that is not a constant is a
// PR id or a pageInfo cursor GitHub itself returned, checked against ID_SHAPE
// and passed as the value of its own `-f` flag.
// The search is read page by page too, so no open PR is left out.
const COMMENT_FIELDS = 'id author { login } body path line originalLine createdAt'
const THREADS = `pageInfo { hasNextPage endCursor } nodes { comments(last: 20) { nodes { ${COMMENT_FIELDS} } } }`

const QUERY = `query($q: String!, $cursor: String) {
  viewer { login }
  search(query: $q, type: ISSUE, first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        id number title url state isDraft reviewDecision updatedAt
        repository { nameWithOwner }
        latestOpinionatedReviews(first: 20) { nodes { state } }
        reviews(last: 20) { nodes { id author { login } state body submittedAt } }
        comments(last: 20) { nodes { id author { login } body createdAt } }
        reviewThreads(first: 30) { ${THREADS} }
      }
    }
  }
}`

// Older threads can hold the newest replies, so threads are read page by page.
const THREADS_QUERY = `query($id: ID!, $cursor: String!) {
  node(id: $id) { ... on PullRequest { reviewThreads(first: 100, after: $cursor) { ${THREADS} } } }
}`

export const FETCH_ARGV = [
  'gh',
  'api',
  'graphql',
  '-f',
  `query=${QUERY}`,
  '-f',
  // Oldest first: a PR opened while the pages are read lands on the last page, so the pages before it do not shift.
  'q=is:pr is:open author:@me org:weeki-io sort:created-asc',
] as const

export const THREADS_ARGV = ['gh', 'api', 'graphql', '-f', `query=${THREADS_QUERY}`] as const

export const ID_SHAPE = /^[A-Za-z0-9+/=_-]{1,200}$/
const MAX_THREAD_PAGES = 20
const MAX_SEARCH_PAGES = 20

/** The search's next page: the fixed search command, with GitHub's own cursor as its one value. */
export const searchArgv = (cursor: string) => {
  if (!ID_SHAPE.test(cursor)) throw new Error('identifiant GitHub inattendu')
  return [...FETCH_ARGV, '-f', `cursor=${cursor}`]
}

export const threadsArgv = (id: string, cursor: string) => {
  if (!ID_SHAPE.test(id) || !ID_SHAPE.test(cursor)) throw new Error('identifiant GitHub inattendu')
  return [...THREADS_ARGV, '-f', `id=${id}`, '-f', `cursor=${cursor}`]
}

const mutation = (field: string) => `mutation($id: ID!) { ${field}(input: { pullRequestId: $id }) { pullRequest { id } } }`

/** The writes: one fixed mutation per action, on the PR whose id is its one value. */
export const ACTION_QUERIES: Record<PrAction, string> = {
  close: mutation('closePullRequest'),
  ready: mutation('markPullRequestReadyForReview'),
  draft: mutation('convertPullRequestToDraft'),
}

export const actionArgv = (action: PrAction, id: string) => {
  if (!ID_SHAPE.test(id)) throw new Error('identifiant GitHub inattendu')
  return ['gh', 'api', 'graphql', '-f', `query=${ACTION_QUERIES[action]}`, '-f', `id=${id}`]
}

export const ACTIVITY_LIMIT = 20

type Author = { login?: string } | null
type Node = {
  id: string
  author: Author
  body: string
  state?: string
  submittedAt?: string | null
  createdAt?: string
  path?: string
  line?: number | null
  originalLine?: number | null
}
type Threads = {
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: { comments: { nodes: Node[] } }[]
}
type Raw = {
  id: string
  number: number
  title: string
  url: string
  state: string
  isDraft: boolean
  reviewDecision: string | null
  updatedAt: string
  repository: { nameWithOwner: string }
  latestOpinionatedReviews: { nodes: { state: string }[] }
  reviews: { nodes: Node[] }
  comments: { nodes: Node[] }
  reviewThreads: Threads
}
type Data = {
  data?: {
    viewer: { login: string }
    search: { pageInfo?: { hasNextPage: boolean; endCursor: string | null }; nodes: Raw[] }
    node?: { reviewThreads: Threads } | null
  }
  errors?: { message: string }[]
}

export type Run = (argv: readonly string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>

/**
 * Everything GitHub sends is drawn as text, and a terminal acts on escape
 * sequences (clipboard writes, links, cursor moves): keep newline and tab,
 * drop every other C0 and C1 control, ESC included.
 */
export const clean = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '')

const who = (author: Author) => clean(author?.login ?? 'ghost')

const inlineOf = (threads: Threads): PrActivity[] =>
  threads.nodes.flatMap(thread =>
    thread.comments.nodes.map(comment => ({
      id: comment.id,
      kind: 'inline' as const,
      author: who(comment.author),
      text: clean(comment.body),
      path: comment.path === undefined ? undefined : clean(comment.path),
      line: comment.line ?? comment.originalLine ?? undefined,
      at: comment.createdAt ?? '',
    })),
  )

const activityOf = (raw: Raw): PrActivity[] => {
  const items: PrActivity[] = []
  for (const review of raw.reviews.nodes) {
    // A review that only wraps inline comments says nothing itself.
    if (!review.submittedAt || (review.state === 'COMMENTED' && review.body === '')) continue
    items.push({ id: review.id, kind: 'review', author: who(review.author), state: review.state === undefined ? undefined : clean(review.state), text: clean(review.body), at: review.submittedAt })
  }
  for (const comment of raw.comments.nodes) {
    items.push({ id: comment.id, kind: 'comment', author: who(comment.author), text: clean(comment.body), at: comment.createdAt ?? '' })
  }
  return items
}

/**
 * GitHub's `reviewDecision` decides when it has one. Without it (a base branch
 * that requires no review), a PR needs changes while some reviewer's latest
 * decisive review (approved, changes requested or dismissed) asks for them.
 */
const needsChanges = (raw: Raw) =>
  raw.reviewDecision !== null
    ? raw.reviewDecision === 'CHANGES_REQUESTED'
    : raw.latestOpinionatedReviews.nodes.some(review => review.state === 'CHANGES_REQUESTED')

const newestFirst = (items: PrActivity[]) => items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, ACTIVITY_LIMIT)

/** Runs one `gh api graphql` call and returns its data; throws a readable message on any failure. */
const ask = async (run: Run, argv: readonly string[]) => {
  const result = await run(argv)
  if (result.exitCode !== 0) {
    throw new Error(`gh a échoué : ${clean(result.stderr.trim().split('\n')[0] ?? '') || `code ${result.exitCode}`}`)
  }
  let data: Data
  try {
    data = JSON.parse(result.stdout)
  } catch {
    throw new Error('réponse de gh illisible')
  }
  if (data.errors?.length) throw new Error(clean(data.errors.map(error => error.message).join('; ')))
  if (!data.data) throw new Error('réponse de gh sans données')
  return data.data
}

/** The viewer's open weeki-io PRs, each with its 20 newest reviews and comments across every thread. */
export const fetchOpenPrs = async (run: Run): Promise<{ login: string; prs: Pr[] }> => {
  const found = await ask(run, FETCH_ARGV)
  const raws = [...found.search.nodes]
  // Every page of the search, or an error: a page that fails or does not say what follows never yields a short list.
  let page = found.search.pageInfo
  for (let pages = 1; page?.hasNextPage; pages++) {
    if (pages >= MAX_SEARCH_PAGES || page.endCursor === null) throw new Error('trop de PR ouvertes à lire')
    const next = (await ask(run, searchArgv(page.endCursor))).search
    // A PR is read once even when two pages both return it.
    raws.push(...next.nodes.filter(node => node.id === undefined || !raws.some(raw => raw.id === node.id)))
    page = next.pageInfo
  }
  if (page === undefined) throw new Error('réponse de gh sans pagination')
  const prs: Pr[] = []
  for (const raw of raws) {
    // The search index lags behind a PR just closed or merged; the PR's own state does not.
    if (raw.id === undefined || raw.state !== 'OPEN') continue
    const items = [...activityOf(raw), ...inlineOf(raw.reviewThreads)]
    let page = raw.reviewThreads.pageInfo
    for (let pages = 0; page.hasNextPage; pages++) {
      if (pages >= MAX_THREAD_PAGES || page.endCursor === null) throw new Error(`trop de fils de discussion sur ${clean(raw.repository.nameWithOwner)}#${raw.number}`)
      const more = (await ask(run, threadsArgv(raw.id, page.endCursor))).node?.reviewThreads
      if (!more) throw new Error('réponse de gh sans fils de discussion')
      items.push(...inlineOf(more))
      page = more.pageInfo
    }
    prs.push({
      id: raw.id,
      repo: clean(raw.repository.nameWithOwner),
      number: raw.number,
      title: clean(raw.title),
      url: clean(raw.url),
      isDraft: raw.isDraft,
      needsChanges: needsChanges(raw),
      updatedAt: raw.updatedAt,
      activity: newestFirst(items),
    })
  }
  return { login: clean(found.viewer.login), prs }
}

/** Closes the PR `id`, marks it ready for review or puts it back to draft; throws a readable message on any failure. */
export const runAction = async (run: Run, action: PrAction, id: string) => {
  await ask(run, actionArgv(action, id))
}
