        const tarPath = join(stage, 'templates.tgz')
        writeFileSync(tarPath, got.buf)
        const memberNames = execFileSync('tar', ['-tzf', tarPath], { encoding: 'utf8', timeout: src.timeout_ms, maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean)
        for (const name of memberNames) {
          const clean = name.replace(/\\/g, '/')
          if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').includes('..')) throw new Error('模板归档包含越界路径：' + name.slice(0, 120))
        }
        const memberVerbose = execFileSync('tar', ['-tvzf', tarPath], { encoding: 'utf8', timeout: src.timeout_ms, maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean)
        for (const line of memberVerbose) if (!/^[-d]/.test(line)) throw new Error('模板归档包含链接或特殊条目，拒绝解压')
        execFileSync('tar', ['-xzf', tarPath, '-C', stage], { stdio: 'pipe', timeout: src.timeout_ms })
