import { defineDocs } from '../kit/define-docs.mjs'

export default defineDocs({
  // Local notes, which are never pages.
  exclude: ['superpowers', 'audits'],
  config: {
    cleanUrls: true,
    markdown: { image: { lazyLoading: true } },
  },
})
