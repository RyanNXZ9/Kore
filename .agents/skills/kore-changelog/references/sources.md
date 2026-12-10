# Fontes e decisões da skill

Fontes oficiais consultadas em 10/12/2026 antes da criação:

- [Agent Skills — Specification](https://agentskills.io/specification): diretório
  com `SKILL.md`, metadados portáveis e referências carregadas sob demanda.
- [Agent Skills — Best practices](https://agentskills.io/skill-creation/best-practices):
  procedimento focado no projeto, exemplos, validação e scripts para passos frágeis.
- [OpenCode — Skills](https://opencode.ai/docs/skills/): descoberta de skills de
  projeto em `.agents/skills/<id>/SKILL.md`, também aceita no OpenCode V2.
- [OpenAI — Prompt engineering](https://help.openai.com/en/articles/6654000-best-practices-for-prompt-engineering-with-the-openai-api):
  instruções explícitas, separação de contexto, formato esperado e exemplos curtos.
- [Git — symbolic-ref](https://git-scm.com/docs/git-symbolic-ref) e
  [rev-parse](https://git-scm.com/docs/git-rev-parse): identificar branch, HEAD
  destacado, histórico raso e fixar referências em commits verificáveis.
- [Git — merge-base](https://git-scm.com/docs/git-merge-base),
  [log](https://git-scm.com/docs/git-log) e [diff](https://git-scm.com/docs/git-diff):
  base comum, contagem por primeiro pai e diferença entre conjuntos de commits e
  comparação de arquivos. A skill distingue `log base..HEAD` de `diff base...HEAD`.
- [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/): notas para pessoas,
  agrupadas por tipo de mudança, em vez de copiar o log dos commits.

As preferências do usuário definem a pergunta sobre quantidade ou branch inteira,
a proteção da principal e a cobertura de todas as mudanças do escopo com texto
simples e breve. As convenções do Kore definem o JSON, os limites da versão Windows
e a publicação literal pelo Actions. Estas regras específicas prevalecem sobre
recomendações genéricas das fontes.
