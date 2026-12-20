        const tarPath = join(stage, 'templates.tgz')
        writeFileSync(tarPath, got.buf)
        execFileSync('tar', ['-xzf', tarPath, '-C', stage], { stdio: 'pipe', timeout: src.timeout_ms })
