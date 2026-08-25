---
title: 带着问题去理解 DeepSeek Harness
description: 通过 17 个问题理解 DeepSeek Harness 的插件、会话持久化、Surface、上下文压缩与 LLM 适配层。
slug: understanding-deepseek-harness-0
pubDate: 2026-08-26
lang: zh
translationKey: understanding-deepseek-harness-0
author: Harold
draft: false
---

## 0x00 概况

<details class="article-question">
<summary>Q1：DSH 默认装了哪些插件，哪些 Profile？</summary>

答

</details>

## 0x01 会话数据结构

<details class="article-question">
<summary>Q2：会话和会话持久化都是插件，而且是两个插件？怎么做到的？</summary>

答

</details>

<details class="article-question">
<summary>Q3：新会话的 Session ID 怎么生成？</summary>

答

</details>

<details class="article-question">
<summary>Q4：Sessions 列表存在哪里，通过哪个插件、哪个接口获取？</summary>

答

</details>

<details class="article-question">
<summary>Q5：自己写的插件想获取 Sessions List，应该怎么做？</summary>

答

</details>

<details class="article-question">
<summary>Q6：Web 界面的 Sessions List 调的是哪个接口？</summary>

答

</details>

<details class="article-question">
<summary>Q7：会话名字存在哪里？</summary>

答

</details>

<details class="article-question">
<summary>Q8：会话很长，后面改名，拉列表时要完整扫描每个持久化文件吗？</summary>

答

</details>

## 0x02 会话持久化格式与性能

<details class="article-question">
<summary>Q9：<code>session.jsonl.zstd</code> 是只追加，还是每加一行都会重写整个文件？</summary>

答

</details>

<details class="article-question">
<summary>Q10：JSONL 靠换行分割，Zstandard Frame 是什么，怎么保证按行读取？</summary>

答

</details>

## 0x03 一个对话轮次

<details class="article-question">
<summary>Q11：新一轮开始时，在哪里组装 Session Messages 并发给上游 LLM？</summary>

答

</details>

<details class="article-question">
<summary>Q12：<code>this.session.append('assistant/chunk', { chunk })</code> 写的是流式碎片，谁把它合并？落盘也全是碎片吗？</summary>

答

</details>

<details class="article-question">
<summary>Q13：解决碎 chunk 的关键是 Surface 吗？日志里碎的和完整的都有，下次怎么挑？</summary>

答

</details>

## 0x04 上下文压缩

<details class="article-question">
<summary>Q14：上下文压缩过程是怎样的？有什么选择和权衡？每次请求会发送所有历史吗？</summary>

答

</details>

<details class="article-question">
<summary>Q15：<code>surface/replace</code> 是替换一个范围吗？下次从头重放时遇到 replace，就去掉被替换内容？</summary>

答

</details>

<details class="article-question">
<summary>Q16：Surface 的内存数据实体什么时候更新？分冷链路和热链路吗？</summary>

答

</details>

## 0x05 LLM 适配层

<details class="article-question">
<summary>Q17：上游 LLM API 支持 Responses、Chat Completions、Claude 等风格，内部用哪一种？在哪里统一转换？</summary>

答

</details>
