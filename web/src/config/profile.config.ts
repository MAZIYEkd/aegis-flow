/**
 * Author Identity & Cross-Suite Links.
 * Isolated here so branding stays consistent across the suite.
 */
export interface SuiteStudioLink {
  id: string;
  name: string;
  tagline: string;
  liveUrl: string;
  repoUrl: string;
}

export const PROFILE_CONFIG = {
  displayName: 'MA ZIYE',
  authorDisplayName: 'MA ZIYE',
  githubHandle: 'MAZIYEkd',
  alternateHandle: 'bbchanchannel',
  affiliation: 'M.S. Student @ Kyushu University',
  portfolioHubUrl: 'https://maziyekd.github.io/',
  currentRepoId: 'aegis-flow',
  currentRepoUrl: 'https://github.com/MAZIYEkd/aegis-flow',
  currentLiveUrl: 'https://maziyekd.github.io/aegis-flow/',
  siblingStudios: [
    {
      id: 'kv-lab',
      name: 'kv-lab',
      tagline: 'KV-Cache quantization & eviction workbench',
      liveUrl: 'https://maziyekd.github.io/kv-lab/',
      repoUrl: 'https://github.com/MAZIYEkd/kv-lab',
    },
    {
      id: 'trace-diff',
      name: 'trace-diff',
      tagline: 'Structural trace & trajectory diffing',
      liveUrl: 'https://maziyekd.github.io/trace-diff/',
      repoUrl: 'https://github.com/MAZIYEkd/trace-diff',
    },
    {
      id: 'aegis-flow',
      name: 'aegis-flow',
      tagline: 'Multi-agent DAG scheduler & circuit breakers',
      liveUrl: 'https://maziyekd.github.io/aegis-flow/',
      repoUrl: 'https://github.com/MAZIYEkd/aegis-flow',
    },
    {
      id: 'prism-rag',
      name: 'prism-rag',
      tagline: 'Hybrid retrieval & rerank workbench',
      liveUrl: 'https://maziyekd.github.io/prism-rag/',
      repoUrl: 'https://github.com/MAZIYEkd/prism-rag',
    },
    {
      id: 'sentinel-eval',
      name: 'sentinel-eval',
      tagline: 'Adversarial eval & judge calibration',
      liveUrl: 'https://maziyekd.github.io/sentinel-eval/',
      repoUrl: 'https://github.com/MAZIYEkd/sentinel-eval',
    },
  ] as readonly SuiteStudioLink[],
} as const;
