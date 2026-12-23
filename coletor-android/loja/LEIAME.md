# Coletor ERP na Google Play

## 1. Gerar o pacote assinado

Na pasta `coletor-android`:

```powershell
powershell -ExecutionPolicy Bypass -File publicar-loja.ps1
```

O script pede a senha da chave de envio (`%USERPROFILE%\.android\coletor-envio.jks`) e deixa pronto o arquivo
`ColetorERP-loja-<versão>.aab`. Guarde uma cópia da chave e da senha fora deste computador.

## 2. Criar o aplicativo na Play Console

- Nome: **Coletor ERP** · Idioma: Português (Brasil) · Tipo: Aplicativo · Gratuito
- Os termos e declarações são aceitos por quem é dono da conta.

## 3. Teste interno (comece por aqui)

Testar e lançar › Teste › Teste interno › Criar versão › enviar o `.aab`.
Em Testadores, crie uma lista com o e-mail Google de cada aparelho (até 100) e mande o link de participação.

**Aparelho que já tem o Coletor instalado por fora da loja:** a assinatura é outra, então a Play não instala por cima.
Confira que não há leitura aguardando envio, desinstale o antigo e instale pelo link. O login e a configuração são refeitos.

## 4. Textos da página

**Descrição curta**

> Separação, conferência e entrega com leitor de código de barras.

**Descrição completa**

> O Coletor ERP é o aplicativo de depósito e entregas da Conexão Atacadista, para uso da equipe autorizada.
>
> • Recebe a próxima tarefa com aviso sonoro e vibração
> • Lê endereços e produtos com o leitor do aparelho ou com coletor de dedo
> • Avisa na hora se a leitura está certa ou errada
> • Guarda as leituras da separação quando a rede cai e envia quando ela volta
> • Registra carregamento, entrega e foto do recebimento
>
> É preciso ter um login criado pela empresa. O aplicativo não tem cadastro aberto ao público.

**Notas da versão 1.5**

> Fotos de entrega e de conferência pela câmera; botões para ligar e abrir a rota.

**Imagens:** `icone-512.png`, `destaque-1024x500.png` e de 2 a 8 capturas de tela (tirar no coletor, com dados de teste).

**Política de privacidade:** `https://conexaoatacadista.tech/coletor-app/privacidade.html` (só abre depois de atualizar o servidor)

## 5. Conteúdo do app (pedido antes do teste fechado e da produção)

- **Acesso ao app:** restrito; informe um login só para a revisão do Google, com um cargo de teste. Não use o login de um funcionário.
- **Anúncios:** não. **Público:** 18 anos ou mais. **Categoria:** Empresas.
- **Segurança dos dados:** coleta identificação do usuário, fotos, atividade no app e identificador do aparelho; finalidade: funcionamento
  do app e gerenciamento da conta; enviados com criptografia; não compartilhados para publicidade; a pessoa pode pedir a exclusão.
  Confira cada resposta: quem responde pela declaração é o dono da conta.
- **Serviço em primeiro plano (uso especial):** precisa de texto e de um vídeo curto. Texto:
  > O operador do depósito toca em "Ficar disponível" e o aparelho mostra um aviso permanente. Enquanto isso o aplicativo consulta o servidor
  > para avisar a próxima separação, mesmo com a tela apagada. Se for interrompido, o operador não recebe a tarefa e o cliente espera no balcão.
  > O serviço termina quando o operador fica indisponível.

  Vídeo: abrir Minha missão, tocar em "Ficar disponível", mostrar o aviso "Coletor ativo", apagar a tela e receber uma missão.

## 6. Produção

Conta **pessoal** criada depois de 13/11/2023: o Google exige antes um teste fechado com 12 pessoas por 14 dias seguidos.
O teste interno não conta para isso.
