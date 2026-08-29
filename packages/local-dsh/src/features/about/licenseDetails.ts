declare const __LOCAL_DSH_LICENSE_TEXT__: string
declare const __LOCAL_DSH_NOTICE_TEXT__: string

const MIT_TERMS = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

function mitLicense(copyright: string): string {
  return `MIT License\n\n${copyright}\n\n${MIT_TERMS}`
}

export interface LicenseDetail {
  name: 'Apache-2.0' | 'MIT'
  notice: string
  text: string
}

export const LICENSE_DETAILS = {
  localDsh: {
    name: 'Apache-2.0',
    notice: __LOCAL_DSH_NOTICE_TEXT__.trim(),
    text: __LOCAL_DSH_LICENSE_TEXT__.trim(),
  },
  dsh: {
    name: 'MIT',
    notice: 'Copyright (c) 2026 DeepSeek',
    text: mitLicense('Copyright (c) 2026 DeepSeek'),
  },
  llamaCpp: {
    name: 'MIT',
    notice: 'Copyright (c) 2023-2026 The ggml authors',
    text: mitLicense('Copyright (c) 2023-2026 The ggml authors'),
  },
  node: {
    name: 'MIT',
    notice: [
      'Copyright Node.js contributors. All rights reserved.',
      'Copyright Joyent, Inc. and other Node contributors. All rights reserved.',
    ].join('\n'),
    text: mitLicense([
      'Copyright Node.js contributors. All rights reserved.',
      'Copyright Joyent, Inc. and other Node contributors. All rights reserved.',
    ].join('\n')),
  },
  pnpm: {
    name: 'MIT',
    notice: [
      'Copyright (c) 2015-2016 Rico Sta. Cruz and other contributors',
      'Copyright (c) 2016-2025 Zoltan Kochan and other contributors',
    ].join('\n'),
    text: mitLicense([
      'Copyright (c) 2015-2016 Rico Sta. Cruz and other contributors',
      'Copyright (c) 2016-2025 Zoltan Kochan and other contributors',
    ].join('\n')),
  },
} as const satisfies Record<string, LicenseDetail>

export type LicenseProjectKey = keyof typeof LICENSE_DETAILS
