import { describe, expect, it } from 'vitest'
import { isCrawler, isSearchEngine } from '../src/lib/crawler'

describe('isCrawler', () => {
  it('knows search engines from visitors', () => {
    const crawlers = [
      'Mozilla/5.0 (Linux; Android 6.0.1) Chrome/141.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (compatible; Baiduspider/2.0)',
    ]
    const visitors = [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 15; CUBOT X90) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36',
    ]
    expect(crawlers.map(isCrawler)).toEqual([true, true, true])
    expect(visitors.map(isCrawler)).toEqual([false, false])
    expect(crawlers.map(isSearchEngine)).toEqual([true, true, true])
    // The app must still open in a scripted browser (tests, speed checks).
    expect(isSearchEngine('Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/141.0 Safari/537.36')).toBe(false)
  })
})
