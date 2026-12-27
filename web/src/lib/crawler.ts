const BOTS = /(?:bot[/;)]|bot$)|crawl|spider|slurp|google-inspectiontool|facebookexternalhit/i

/** A search engine or another robot reading the page. */
export const isSearchEngine = (userAgent: string) => BOTS.test(userAgent)

/** Not a visitor to count: a search engine, or a browser run by a script. */
export const isCrawler = (userAgent: string) =>
  isSearchEngine(userAgent) || /headless|lighthouse/i.test(userAgent)
