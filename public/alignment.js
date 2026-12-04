(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReadingAlignment = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  function words(text) {
    return String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/-/g, ' ').match(/[a-z0-9]+(?:'[a-z0-9]+)*/g) || [];
  }
  function distance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = next;
    }
    return prev[b.length];
  }
  function near(a, b) {
    // Similar spelling is uncertainty, never proof of acceptable pronunciation.
    return a.length >= 4 && b.length >= 4 && distance(a, b) / Math.max(a.length, b.length) <= 0.25;
  }
  function compare(reference, transcript) {
    const original = words(reference), recognized = words(transcript);
    const dp = Array.from({ length: original.length + 1 }, () => Array(recognized.length + 1).fill(0));
    for (let i = 0; i <= original.length; i++) dp[i][0] = i;
    for (let j = 0; j <= recognized.length; j++) dp[0][j] = j;
    for (let i = 1; i <= original.length; i++) for (let j = 1; j <= recognized.length; j++) {
      const cost = original[i-1] === recognized[j-1] ? 0 : near(original[i-1], recognized[j-1]) ? 0.6 : 1;
      dp[i][j] = Math.min(dp[i-1][j] + 1, dp[i][j-1] + 1, dp[i-1][j-1] + cost);
    }
    let i = original.length, j = recognized.length;
    const result = [], extraWords = [];
    const eq = (a,b) => Math.abs(a-b) < 0.0001;
    while (i || j) {
      const a = original[i-1], b = recognized[j-1];
      const cost = a === b ? 0 : a && b && near(a,b) ? 0.6 : 1;
      if (i && j && eq(dp[i][j], dp[i-1][j-1] + cost)) {
        result.push({ word: a, matched: b, status: cost === 0 ? 'green' : cost === 0.6 ? 'black' : 'red', reason: cost === 0 ? '识别一致' : cost === 0.6 ? '近似词，建议回听确认' : '识别到不同词' });
        i--; j--;
      } else if (i && eq(dp[i][j], dp[i-1][j] + 1)) {
        result.push({ word: a, matched: null, status: 'red', reason: '未识别到，可能漏读或识别失败' });
        i--;
      } else { extraWords.push(b); j--; }
    }
    result.reverse(); extraWords.reverse();
    const points = result.reduce((n,r) => n + (r.status === 'green' ? 1 : r.status === 'black' ? 0.5 : 0), 0);
    // An empty transcript is unavailable, not a zero pronunciation score.
    const score = recognized.length && original.length ? Math.round(100 * points / (original.length + extraWords.length)) : null;
    return { words: result, extraWords, score, provider: 'browser-text-alignment' };
  }
  return { words, distance, compare };
});
