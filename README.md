# REALMS

Plataforma para criar campanhas e jogar RPG de mesa online com amigos.

**[Acessar o site](https://arthurnunesdev.github.io/RPG/)**

## O que o site faz

- **Contas e papéis:** cadastro por e-mail, recuperação de senha, foto de perfil e escolha da experiência padrão (mestre, jogador ou observador). Só contas de mestre criam campanhas.
- **Biblioteca de sistemas:** Ordem Paranormal, D&D 5e e Tormenta20 oficiais, além de sistemas personalizados (que usam uma ficha genérica).
- **Campanhas:** cada campanha tem uma sala com PIN fixo de 8 caracteres. Quem entra pelo PIN vira jogador ou observador, conforme o próprio perfil.
- **Participantes:** o mestre troca jogador ↔ observador, remove alguém (que só volta se ele liberar) e vê a lista de removidos.
- **Personagens:** fichas por sistema, NPCs do mestre (aliado, inimigo, neutro) e envio de ficha para aprovação do mestre.
- **Sala da sessão:** chat, participantes online e trilha sonora sincronizada. Também tem os mapas com pedido de acesso, anotações, borracha, tokens de personagens e enquadramento compartilhado.
- **Combate (só Ordem Paranormal):** a iniciativa é rolada no início e o mestre controla os turnos. Os jogadores pedem ataques, habilidades e reações, e as rolagens acontecem no banco. Há também efeitos contínuos e dano/cura manual.
- **Dados:** rolagens pessoais ou compartilhadas com a campanha, sorteadas no servidor.
- **Amigos:** código de amigo, solicitações e status online.

## Arquitetura

| Parte | Onde fica |
| --- | --- |
| Frontend (React 19, Vite, React Router, Lucide) | `src/` |
| Banco, regras de acesso (RLS) e lógica do combate | `supabase/migrations/` (PostgreSQL / Supabase) |
| Entrada por PIN, criação da sala, saída e exclusão de campanha | `supabase/functions/realm-sessions/` (Edge Function) |
| Arquivos de mapas, músicas e fotos | Supabase Storage (`campaign-assets`, privado; `profile-avatars`, público) |
| Hospedagem | GitHub Pages via `.github/workflows/deploy-pages.yml` |

Toda regra importante está no banco: o frontend não decide quem pode o quê.

## Executar localmente

```bash
npm install
cp .env.example .env.local   # credenciais públicas do Supabase
npm run dev
```

`npm run build` gera a versão de produção em `dist/`.

## Banco de dados

As migrações em `supabase/migrations/` recriam o banco do zero, em ordem. Para aplicar as novas no projeto publicado:

```bash
supabase link --project-ref ktklhzngmtmgexzpofms
supabase db push --include-all
```

`--include-all` é necessário porque `20261113022300_record_character_campaign_approval_columns.sql` registra objetos que já existiam no banco publicado mas nunca tinham sido versionados. Esse arquivo é condicional e não altera nada onde os objetos já existem.

Para publicar a Edge Function:

```bash
supabase functions deploy realm-sessions
```

## Publicação

Cada commit na `main` dispara o build e a publicação no GitHub Pages. O build lê as credenciais públicas de `.env.example`.

Nunca coloque a chave `service_role` ou qualquer chave secreta no frontend ou no `.env.example`.

## Limitações conhecidas

- O combate automático só existe para Ordem Paranormal; D&D 5e e Tormenta20 ainda não têm motor de combate.
- Sistemas personalizados não têm um modelo de ficha próprio.
