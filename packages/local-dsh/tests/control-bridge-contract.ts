import readyState from '../../../contracts/control-bridge/state-ready.json'
import stoppedState from '../../../contracts/control-bridge/state-stopped.json'

import type { BridgeState } from '../src/platform/control-bridge/types.ts'

// Rust 单元测试保证这份 fixture 是真实的 serde 输出；这里由 TypeScript
// 编译器保证同一份 JSON 仍满足插件侧维护的协议类型。
const _readyStateContract: BridgeState = readyState
const _stoppedStateContract: BridgeState = stoppedState

void _readyStateContract
void _stoppedStateContract
