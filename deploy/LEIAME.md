# ERP em um VPS

Passo a passo para colocar o ERP na internet, em um servidor próprio com HTTPS.
Os scripts desta pasta foram escritos para **Ubuntu ou Debian**.

## O que ter antes

- Um VPS Ubuntu 22.04/24.04 ou Debian 12, com **2 GB de memória ou mais** (4 GB dá mais folga no build).
  Na contratação, escolha **somente o sistema operacional**, sem painel de controle nem aplicativos:
  eles ocupam as portas 80 e 443, que o ERP precisa.
- Um domínio ou subdomínio (ex.: `erp.suaempresa.com.br`) com um registro **A** apontando para o IP do VPS.
  O HTTPS só funciona depois que esse registro estiver valendo.
- Acesso SSH ao VPS como root (ou usuário com sudo).

## 1. Dar ao servidor acesso ao repositório

O sistema vem do repositório **`Trindadelucas0/erp---`**, branch **`frontend`**. Enquanto ele for público,
pule este passo. Se ficar privado, no VPS:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/erp_deploy -N ""
cat ~/.ssh/erp_deploy.pub
```

No GitHub, abra o repositório › **Settings › Deploy keys › Add deploy key**, cole a chave mostrada e
deixe **sem** permissão de escrita. Depois, no VPS:

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/erp_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
```

## 2. Baixar o sistema

```bash
git clone --branch frontend https://github.com/Trindadelucas0/erp---.git /opt/erp
cd /opt/erp
```

Com o repositório privado (passo 1), use o endereço `git@github.com:Trindadelucas0/erp---.git`.

## 3. (Opcional) Levar os dados atuais

Sem este passo o servidor começa com um banco vazio, só com o administrador.
Para começar com os dados do seu computador, copie a pasta `frontend/dados` **antes** de instalar
(do seu computador, no PowerShell):

```powershell
scp -r "C:\Users\SEU_USUARIO\Documents\GitHub\erp---\frontend\dados" root@IP_DO_VPS:/opt/erp/frontend/
```

Não copie com o ERP do seu computador gravando ao mesmo tempo, e apague no servidor o arquivo
`/opt/erp/frontend/dados/instancia.lock`, se ele vier junto.

## 4. Instalar

```bash
sudo bash deploy/instalar.sh erp.suaempresa.com.br
```

O script instala Node e Caddy, ajusta o relógio do servidor para o horário de Brasília, monta o sistema,
cria o serviço `erp` (liga sozinho e reinicia se cair), configura o HTTPS, fecha o firewall (só SSH, 80 e 443)
e agenda o backup diário.

O horário importa: datas de venda, emissão e vencimento usam o relógio do servidor. Para outro fuso,
rode com `ERP_FUSO`, por exemplo `sudo ERP_FUSO=America/Manaus bash deploy/instalar.sh erp.suaempresa.com.br`.

## 5. Definir a senha do administrador

No servidor publicado a **senha de exemplo não entra**: quem tenta recebe um aviso na tela de login.
Defina uma senha nova (8 caracteres ou mais):

```bash
sudo systemctl stop erp
cd /opt/erp/frontend
sudo -u erp node scripts/definir-senha.mjs admin
sudo systemctl start erp
```

No lugar de `admin` pode ir o CPF da pessoa. Se o script disser que não achou o banco, abra a tela de
login, tente entrar uma vez (o sistema cria o banco, mesmo recusando) e repita.

Depois, pelo próprio sistema, cadastre um acesso para cada pessoa da equipe, com o cargo certo.
Pessoas que vieram do banco de exemplo também precisam de senha nova.

## Atualizar o sistema

Depois de um push na branch `frontend` do `Trindadelucas0/erp---`:

```bash
cd /opt/erp
sudo bash deploy/atualizar.sh
```

### Servidor instalado a partir de outro repositório ou branch

Servidores antigos foram instalados pela `cliente/design` de outro repositório. Para passar a atualizar pelo
`Trindadelucas0/erp---` (uma vez só; os dados em `frontend/dados` não são tocados pelo Git):

```bash
cd /opt/erp
sudo git remote set-url origin https://github.com/Trindadelucas0/erp---.git
sudo git fetch origin frontend
sudo git checkout -B frontend origin/frontend
sudo bash deploy/atualizar.sh
```

### Voltar para a versão anterior

Se a atualização falhar ou sair com problema, volte com o código que o `atualizar.sh` mostrou em
"Versão: antiga -> nova" (os dados não são alterados):

```bash
cd /opt/erp
sudo bash deploy/voltar.sh CODIGO_DA_VERSAO
```

A próxima atualização continua sendo `sudo bash deploy/atualizar.sh`.

Para conferir de onde o servidor atualiza: `git -C /opt/erp remote -v` e `git -C /opt/erp branch --show-current`.

Faz uma cópia dos dados, baixa a versão nova, monta e liga de novo. O sistema fica fora do ar por alguns minutos.

## Backup

- O sistema guarda sozinho uma cópia por dia do banco em `frontend/dados/backups` (14 dias).
- `deploy/backup.sh` roda todo dia às 02:30 e guarda a pasta de dados inteira em `/var/backups/erp` (30 cópias).
- **As duas ficam no mesmo servidor.** Leve as cópias para fora dele com frequência, por exemplo do seu computador:

```powershell
scp root@IP_DO_VPS:/var/backups/erp/* "C:\Backups ERP\"
```

Para restaurar uma cópia:

```bash
sudo systemctl stop erp
sudo tar -xzf /var/backups/erp/dados-AAAA-MM-DD-HHMMSS.tar.gz -C /opt/erp/frontend
sudo chown -R erp:erp /opt/erp/frontend/dados
sudo systemctl start erp
```

## Comandos úteis

| Para | Comando |
|---|---|
| Ver se está rodando | `systemctl status erp` |
| Ver as mensagens do sistema | `journalctl -u erp -n 100 --no-pager` |
| Reiniciar | `sudo systemctl restart erp` |
| Ver as mensagens do HTTPS | `journalctl -u caddy -n 50 --no-pager` |

## O que este servidor protege

- Login: 5 senhas erradas seguidas travam aquela pessoa, naquele endereço, por 15 minutos.
- Senha de exemplo recusada.
- A porta do sistema (3333) só atende o próprio servidor; de fora só entra HTTPS.

## Limites

- Só **uma** cópia do sistema pode rodar sobre a mesma pasta de dados.
- Os dados ficam em arquivo. Serve para uma equipe pequena; para uso maior, o caminho é um banco de dados.
- A chave da IA de orçamentos, se usada, vai em `frontend/.env.local` (veja `frontend/.env.example`), seguida de `sudo systemctl restart erp`.
