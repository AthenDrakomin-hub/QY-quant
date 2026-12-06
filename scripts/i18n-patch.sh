#!/bin/sh
# i18n-patch.sh — 把 OpenTrader 前端主 bundle 里的策略入口文案本地化为 CCR/CCG 风格
# 用法: i18n-patch.sh <frontend-assets-dir>
# 该脚本在 Dockerfile 的 RUNNER 阶段执行，作用于构建产物（index-*.js）。
# 用 perl 处理 CRLF + UTF-8 字节，不依赖 python。

set -e
ASSETS_DIR="$1"
[ -n "$ASSETS_DIR" ] || { echo "usage: i18n-patch.sh <assets-dir>"; exit 1; }

# 找 vite 主 bundle（含 'Grid bot' 的那个 index-*.js）
MAIN_JS=$(grep -lF 'Grid bot' "$ASSETS_DIR"/index-*.js 2>/dev/null | head -1)
if [ -z "$MAIN_JS" ]; then
  echo "WARN: no index-*.js with 'Grid bot' found in $ASSETS_DIR, skipping i18n patch"
  exit 0
fi

echo "[i18n-patch] patching $MAIN_JS"
perl -i -pe '
  s/children: "New bot"/children: "\xe6\x96\xb0\xe5\xbb\xba\xe7\xad\x96\xe7\x95\xa5"/g;
  s/href: Js\("grid-bot\/create"\), children: "Grid bot"/href: Js("grid-bot\/create"), children: "\xe7\x8e\xb0\xe8\xb4\xa7\xe6\x99\xba\xe8\x83\xbd\xe7\xbd\x91\xe6\xa0\xbc\xef\xbc\x88\xe7\xb1\xbbCCR\xef\xbc\x89"/g;
  s/href: Js\("dca-bot\/create"\), children: "DCA bot"/href: Js("dca-bot\/create"), children: "\xe5\x90\x88\xe7\xba\xa6\xe5\x8f\x8c\xe5\x90\x91\xe5\xbc\x95\xe6\x83\x8e\xef\xbc\x88\xe7\xb1\xbbCCG\xef\xbc\x89"/g;
  s/href: Js\("bot\/create"\), children: "Custom bot"/href: Js("bot\/create"), children: "\xe8\x87\xaa\xe5\xae\x9a\xe4\xb9\x89\xe7\xad\x96\xe7\x95\xa5"/g;
' "$MAIN_JS"

echo "[i18n-patch] done. verifying..."
grep -c '现货智能网格' "$MAIN_JS" || true
grep -c '合约双向引擎' "$MAIN_JS" || true
