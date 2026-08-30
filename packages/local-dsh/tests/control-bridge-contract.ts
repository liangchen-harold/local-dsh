import readyState from '../../../tests/fixtures/control-bridge/state-ready.json'
import liteState from '../../../tests/fixtures/control-bridge/state-lite.json'
import stoppedState from '../../../tests/fixtures/control-bridge/state-stopped.json'

import type { BridgeState } from '../src/platform/control-bridge/types.ts'

// Rust 单元测试保证这份 fixture 是真实的 serde 输出；这里由 TypeScript
// 编译器保证同一份 JSON 仍满足插件侧维护的协议类型。
function contractState(state: typeof readyState | typeof liteState | typeof stoppedState): BridgeState {
  const edition = state.runtime.edition
  if (edition !== 'lite' && edition !== 'full') throw new Error(`invalid runtime edition: ${edition}`)
  return {
    ...state,
    runtime: { edition },
  }
}

const _readyStateContract = contractState(readyState)
const _liteStateContract = contractState(liteState)
const _stoppedStateContract = contractState(stoppedState)

void _readyStateContract
void _liteStateContract
void _stoppedStateContract
