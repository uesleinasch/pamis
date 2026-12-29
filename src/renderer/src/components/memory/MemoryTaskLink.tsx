import { Typography } from 'antd'
import { useNavigate } from 'react-router-dom'
import type { Task } from '@shared/types'

export function MemoryTaskLink({ task }: { task: Task }): React.JSX.Element {
  const navigate = useNavigate()
  const route = `/task/${task.id}`
  return (
    <Typography.Link
      className="ct-ellipsis"
      href={`#${route}`}
      title={task.name}
      onClick={(event) => {
        event.preventDefault()
        void navigate(route)
      }}
      style={{ display: 'block' }}
    >
      <span className="ct-wf-mono">#{task.id}</span> {task.name}
    </Typography.Link>
  )
}
