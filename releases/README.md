# 幕星 MX 预编译包（v0.6.9）

本目录的 exe / fpk 是大文件，**不要直接 `git add` 推送**（GitHub 普通仓库单文件上限 100MB，exe 有 294MB）。

## 推荐：用 GitHub Release 上传（最简单，无需 LFS）

1. 先把**源码**推送到仓库（本目录的 `releases/` 已被 `.gitignore` 排除 exe/fpk，不会误传）：
   ```bash
   cd 幕星MX-开源源码
   git init
   git add .
   git commit -m "Initial commit: 幕星 MX v0.6.9"
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git branch -M main
   git push -u origin main
   ```

2. 打开 GitHub 仓库页面 → 右侧 **Releases** → **Create a new release**
   - Tag: `v0.6.9`
   - Title: `幕星 MX v0.6.9`
   - 在 **Attach binaries** 处拖入这两个文件：
     - `幕星 MX -0.6.9.exe`（Windows 安装器，294MB）
     - `幕星 MX -0.6.9.fpk`（飞牛 NAS 安装包，102MB）
   - 点 **Publish release**

   这样用户能在 Releases 页面直接下载，且不占仓库体积。

## 备选：Git LFS（想让大文件也进仓库时用）

```bash
# 安装 Git LFS（https://git-lfs.com）
git lfs install
git lfs track "*.exe" "*.fpk"
git add .gitattributes
git add releases/*.exe releases/*.fpk
git commit -m "Add release binaries via LFS"
git push
```
注意：GitHub LFS 免费额度只有 10GB 流量/月，大文件下载频繁会超额。

## 文件说明

| 文件 | 用途 |
|------|------|
| `幕星 MX -0.6.9.exe` | Windows 端安装器（PyInstaller 单文件，双击安装后自动创建桌面快捷方式，浏览器版） |
| `幕星 MX -0.6.9.fpk` | 飞牛 NAS（fnOS）安装包，Docker/套件方式部署 |
