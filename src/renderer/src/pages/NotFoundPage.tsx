import { Button, Result } from 'antd'
import { useNavigate } from 'react-router-dom'

export function NotFoundPage(): React.JSX.Element {
  const navigate = useNavigate()
  return (
    <Result
      status="404"
      title="Esta tela não existe"
      subTitle="O link pode ser de uma versão antiga ou de algo que foi excluído."
      extra={
        <Button type="primary" onClick={() => void navigate('/')}>
          Ir para Tarefas
        </Button>
      }
    />
  )
}
