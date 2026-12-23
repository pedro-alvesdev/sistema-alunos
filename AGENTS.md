# Regras do Projeto — Laboratório STEAM

- Stack: HTML, CSS e JavaScript puro (sem frameworks), Supabase JS v2 e hospedagem na Vercel.
- Identificadores internos de disciplina: usar apenas 'steam' (nunca 'maker') e 'ciencias'.
- Usuários fixos no Supabase Auth: steam@lab.local, ciencias@lab.local e fetec@lab.local.
- Segurança: todo dado vindo do banco inserido em innerHTML deve passar por escapeHtml(); evitar handlers inline (onclick) com strings dinâmicas; nunca colocar senhas ou chaves privadas no frontend.
- Fluxo de trabalho: antes de editar vários arquivos ou gerar SQL, sempre criar um plano (/plan) e aguardar minha aprovação.
- Proteção: nunca fazer alterações direto na branch main nem executar git push sem minha confirmação explícita.
