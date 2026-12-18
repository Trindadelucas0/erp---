# Regras do projeto

## Branch de trabalho

- Toda programação vai para a branch `frontend` do `Trindadelucas0/erp---`. Nunca para a `main`.
- Antes de editar, commitar ou fazer push, confirme que a branch atual é `frontend`. Se não for, mude para ela antes de continuar.
- O servidor (VPS) atualiza pela `frontend`: depois do push, rode `cd /opt/erp && sudo bash deploy/atualizar.sh` nele (veja `deploy/LEIAME.md`).
- Antes de subir qualquer coisa (commit ou push), sempre faça um code review das mudanças e corrija os problemas encontrados.

## Design das telas

- Todo o design e as telas devem ser pensados para que o Claude, com acesso ao computador, consiga usá-los com facilidade:
  - campos com rótulo ligado (`<label htmlFor>` + `id`) e `name` estável e descritivo;
  - botões com texto visível ou `aria-label`; elementos nativos (`button`, `input`, `select`) em vez de `div` clicável;
  - ações importantes visíveis, não só no hover ou escondidas em menus;
  - alvos de clique de bom tamanho e sem sobreposição (avisos/popups não cobrindo campos);
  - estados e erros escritos na tela, não só por cor ou ícone.
- Nunca faça commit, merge ou push direto na `main`, e nunca abra PR com destino à `main`, a não ser que o usuário peça isso de forma explícita.
