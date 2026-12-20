      /* 已经是 git 仓库就走增量拉取：几百 MB 的 tar 每次全量下载太浪费。 */
      if (existsSync(join(dest, '.git'))) {
        if (options.dry_run === true) return { key: 'nuclei', action: 'dry-run', mode: 'git', dest: dest }
        try {
          execFileSync('git', ['-C', dest, 'pull', '--ff-only'], { stdio: 'pipe', timeout: src.timeout_ms })
          const count = this.#countTemplates(dest)
          this.#intelLog({ key: 'nuclei', action: 'git-pull', dest: dest, templates: count })
          /* 把「刷新过」记进 platform config：环境适配页读的就是这三个键。
             不写的话，面板点完更新仍显示「从未刷新记录 / 0 个」（R21 审计 RB-04）。 */
          this.#recordTemplatesRefresh(dest, count, '')
          return { key: 'nuclei', action: 'updated', mode: 'git-pull', dest: dest, templates: count }
        } catch (e) {
          /* git 失败就退回整包下载 —— 但要说清是哪种方式成功的 */
          this.#intelLog({ key: 'nuclei', action: 'git-pull-failed', error: String((e && e.message) || e) })
        }
      }
